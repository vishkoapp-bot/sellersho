package auth

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"errors"
	"fmt"
	"math/big"
	"time"

	"github.com/drup/platform/internal/database/seeder"
	"github.com/drup/platform/internal/dependencybudget"
	"github.com/drup/platform/internal/ippanel"
	"github.com/drup/platform/internal/observability"
	"github.com/drup/platform/internal/phone"
	"github.com/drup/platform/internal/repository"
	"github.com/google/uuid"
)

var ErrOTPStoreUnavailable = errors.New("OTP reservation unavailable")
var ErrOTPDeliveryUnknown = errors.New("OTP SMS delivery outcome unknown")
var ErrOTPDeliveryFailed = errors.New("OTP SMS delivery failed")
var ErrOTPCooldown = errors.New("OTP resend cooldown is active")

const (
	LoginOTPLifetime          = 2 * time.Minute
	SupplierMemberOTPLifetime = 5 * time.Minute
	OTPResendCooldown         = 30 * time.Second
)

type OTPService struct {
	redisClient *repository.RedisClient
	env         string
	sms         *ippanel.Client
	patternCode string
	logSMS      func(context.Context, string, string, string, string, string)
}

func NewOTPService(redisClient *repository.RedisClient, env string) *OTPService {
	return &OTPService{redisClient: redisClient, env: env}
}

// observeOTP records one OTP script as its own series (PERF-04 D-05: the
// hook can only see the "eval" command name, so OTP scripts were
// indistinguishable from hold scripts in metrics).
func observeOTP(ctx context.Context, op string, start time.Time, err error) {
	outcome := "success"
	if err != nil {
		outcome = "error"
		if ctx.Err() == context.DeadlineExceeded {
			outcome = "timeout"
		}
	}
	observability.Default.Observe("redis", op, outcome, time.Since(start))
}

func (s *OTPService) ConfigureSMS(client *ippanel.Client, patternCode string, logger func(context.Context, string, string, string, string, string)) {
	s.sms = client
	s.patternCode = patternCode
	s.logSMS = logger
}

func (s *OTPService) IsDemoMode() bool {
	return seeder.IsDevEnvironment(s.env)
}

// GenerateAndStoreOTP creates a 4-digit code and stores it in Redis with a 2-minute TTL
func (s *OTPService) GenerateAndStoreOTP(ctx context.Context, mobile string) (string, error) {
	mobile = phone.Normalize(mobile)
	return "", s.sendOTP(ctx, mobile, "otp", loginOTPKeys(mobile), 9000, LoginOTPLifetime)
}

// LoginOTPTiming reads both deadlines without revealing or refreshing the code.
func (s *OTPService) LoginOTPTiming(ctx context.Context, mobile string) (expiresIn, resendAfter time.Duration, err error) {
	keys := loginOTPKeys(phone.Normalize(mobile))
	pipe := s.redisClient.Client.TxPipeline()
	expiry := pipe.PTTL(ctx, keys[0])
	retry := pipe.PTTL(ctx, keys[1])
	_, err = pipe.Exec(ctx)
	return expiry.Val(), retry.Val(), err
}

// SendSupplierMemberOTP sends a six-digit invitation code to the employee.
// The invitation namespace and code length keep it separate from login OTPs.
func (s *OTPService) SendSupplierMemberOTP(ctx context.Context, supplierID, inviterID, mobile, roleKey string) error {
	mobile = phone.Normalize(mobile)
	return s.sendOTP(ctx, mobile, "supplier_member_otp", supplierMemberOTPKeys(supplierID, inviterID, mobile, roleKey), 900000, SupplierMemberOTPLifetime)
}

func loginOTPKeys(mobile string) []string {
	return []string{"otp:" + mobile, "otp:cooldown:" + mobile, "otp:attempts:" + mobile}
}

func supplierMemberOTPKeys(supplierID, inviterID, mobile, roleKey string) []string {
	const prefix = "otp:supplier-member:"
	binding := fmt.Sprintf("%q/%q/%q/%q", supplierID, inviterID, mobile, roleKey)
	challenge := fmt.Sprintf("%x", sha256.Sum256([]byte(binding)))
	return []string{
		prefix + "code:" + challenge,
		prefix + "recipient:" + mobile,
		prefix + "attempts:" + challenge,
		prefix + "inviter:" + inviterID,
	}
}

func (s *OTPService) sendOTP(ctx context.Context, mobile, messageType string, keys []string, codeCount int64, ttl time.Duration) error {
	if !phone.IsValid(mobile) {
		return errors.New("invalid mobile number")
	}
	if s == nil || s.redisClient == nil || s.redisClient.Client == nil {
		return ErrOTPStoreUnavailable
	}
	if s.sms == nil && (!s.IsDemoMode() || messageType != "otp") {
		return errors.New("OTP SMS provider is not configured")
	}
	value, err := rand.Int(rand.Reader, big.NewInt(codeCount))
	if err != nil {
		return errors.New("failed to generate OTP")
	}
	code := fmt.Sprint(value.Int64() + codeCount/9)
	generation := uuid.NewString()
	const reserve = `
if redis.call('EXISTS',KEYS[2])==1 then return {0} end
if KEYS[4] and redis.call('EXISTS',KEYS[4])==1 then return {0} end
local previousCode = redis.call('GET',KEYS[1]) or ''
local previousCodeTTL = redis.call('PTTL',KEYS[1])
local previousAttempts = redis.call('GET',KEYS[3]) or ''
local previousAttemptsTTL = redis.call('PTTL',KEYS[3])
local clock = redis.call('TIME')
local now = clock[1]*1000+math.floor(clock[2]/1000)
local previousCodeExpiry = previousCodeTTL>0 and now+previousCodeTTL or 0
local previousAttemptsExpiry = previousAttemptsTTL>0 and now+previousAttemptsTTL or 0
redis.call('SET',KEYS[2],ARGV[1],'EX',ARGV[3])
if KEYS[4] then redis.call('SET',KEYS[4],ARGV[1],'EX',ARGV[3]) end
redis.call('SET',KEYS[1],ARGV[2],'EX',ARGV[4])
redis.call('DEL',KEYS[3])
return {1, previousCode, previousCodeExpiry, previousAttempts, previousAttemptsExpiry}`
	reserveStart := time.Now()
	reservation, err := s.redisClient.Client.Eval(ctx, reserve, keys, generation, code, int(OTPResendCooldown/time.Second), int(ttl/time.Second)).Slice()
	observeOTP(ctx, "otp_reserve", reserveStart, err)
	if err != nil {
		return fmt.Errorf("%w: reservation could not be confirmed", ErrOTPStoreUnavailable)
	}
	if len(reservation) == 1 && reservation[0] == int64(0) {
		return ErrOTPCooldown
	}
	if len(reservation) != 5 || reservation[0] != int64(1) {
		return fmt.Errorf("%w: invalid reservation result", ErrOTPStoreUnavailable)
	}
	if s.sms == nil {
		return nil
	}
	ids, sendErr := s.sms.SendPattern(ctx, mobile, s.patternCode, map[string]string{"code": code})
	if sendErr != nil {
		status := "failed"
		if dependencybudget.IsAmbiguous(sendErr) {
			status = "unknown"
		} else {
			// A definite rejection leaves an earlier delivered code usable for
			// its remaining lifetime. Guard the restore by generation so it
			// cannot overwrite a newer or already consumed reservation.
			cleanup, cancel := context.WithTimeout(context.WithoutCancel(ctx), 250*time.Millisecond)
			const rollback = `
if redis.call('GET',KEYS[2])~=ARGV[1] or redis.call('GET',KEYS[1])~=ARGV[2] then return 0 end
if not KEYS[4] then redis.call('DEL',KEYS[2]) end
local clock = redis.call('TIME')
local now = clock[1]*1000+math.floor(clock[2]/1000)
if ARGV[3]=='' or tonumber(ARGV[4])<=now then return redis.call('DEL',KEYS[1],KEYS[3]) end
redis.call('SET',KEYS[1],ARGV[3],'PXAT',ARGV[4])
if ARGV[5]~='' and tonumber(ARGV[6])>now then
  redis.call('SET',KEYS[3],ARGV[5],'PXAT',math.min(tonumber(ARGV[4]),tonumber(ARGV[6])))
else
  redis.call('DEL',KEYS[3])
end
return 1`
			s.redisClient.Client.Eval(cleanup, rollback, keys, generation, code,
				reservation[1], reservation[2], reservation[3], reservation[4]).Err()
			cancel()
		}
		if s.logSMS != nil {
			s.logSMS(ctx, mobile, messageType, status, "", sendErr.Error())
		}
		if status == "unknown" {
			return fmt.Errorf("%w: %w", ErrOTPDeliveryUnknown, sendErr)
		}
		return fmt.Errorf("%w: %w", ErrOTPDeliveryFailed, sendErr)
	}
	if s.logSMS != nil {
		s.logSMS(ctx, mobile, messageType, "sent", ids[0], "")
	}
	_ = s.redisClient.Client.Set(ctx, "sms:bulk:"+ids[0], ids[0], 30*24*time.Hour).Err()
	return nil
}

// VerifyOTP checks if the provided code matches the Redis stored code
func (s *OTPService) VerifyOTP(ctx context.Context, mobile, inputCode string) bool {
	verified, err := s.verifyOTP(ctx, loginOTPKeys(phone.Normalize(mobile)), inputCode, LoginOTPLifetime)
	return err == nil && verified
}

// VerifySupplierMemberOTP checks and consumes the invitation in one Redis operation.
func (s *OTPService) VerifySupplierMemberOTP(ctx context.Context, supplierID, inviterID, mobile, roleKey, inputCode string) (bool, error) {
	keys := supplierMemberOTPKeys(supplierID, inviterID, phone.Normalize(mobile), roleKey)
	return s.verifyOTP(ctx, keys, inputCode, SupplierMemberOTPLifetime)
}

func (s *OTPService) verifyOTP(ctx context.Context, keys []string, inputCode string, ttl time.Duration) (bool, error) {
	if s == nil || s.redisClient == nil || s.redisClient.Client == nil {
		return false, ErrOTPStoreUnavailable
	}
	const script = `
local code = redis.call('GET', KEYS[1])
if not code then return 0 end
if tonumber(redis.call('GET', KEYS[3]) or '0') >= 5 then return 0 end
if code == ARGV[1] then
  redis.call('DEL', KEYS[1], KEYS[3])
  if not KEYS[4] then redis.call('DEL', KEYS[2]) end
  return 1
end
local attempts = redis.call('INCR', KEYS[3])
redis.call('EXPIRE', KEYS[3], ARGV[2])
if attempts >= 5 then
  redis.call('DEL', KEYS[1])
  if not KEYS[4] then redis.call('DEL', KEYS[2]) end
end
return 0
`
	verifyStart := time.Now()
	result, err := s.redisClient.Client.Eval(ctx, script, keys, inputCode, int(ttl/time.Second)).Int()
	observeOTP(ctx, "otp_verify", verifyStart, err)
	if err != nil {
		return false, fmt.Errorf("%w: verification could not be confirmed", ErrOTPStoreUnavailable)
	}
	return result == 1, nil
}
