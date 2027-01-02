# Bale DNS recovery

The backend connects to `https://tapi.bale.ai` without a gateway IP in
Compose or /etc/hosts. On a new direct connection the Bale client tries
the system resolver first. A failure, timeout or absence of usable public
addresses triggers bounded, concurrent queries to the two authoritative
servers for bale.ai. Only aliases under bale.ai are followed. The original
hostname remains the HTTPS identity. The fallback runs before any HTTP
request is sent. Idle connections expire after two seconds, before the
poller retries after an error. This allows a new lookup even if the old
HTTP/2 connection stayed open. Active requests are unaffected.
Never resubmit invoices to diagnose a resolver failure.

The fallback addresses in backend/internal/payment/bale_dns.go identify
the DNS service, not the bot API. If the delegation changes, check the
delegation and the nameservers' current addresses from independent networks.
Verify the authoritative answers for the bot hostname and its CNAME target
from the origin network. Re-test and release updated resolver addresses if
needed. DNS alone cannot recover a provider outage or invalid certificate.

## Checks after a rolling release

- Confirm the release identity and readiness. Verify that the new backend
  container has no manual mapping for tapi.bale.ai. A plain nslookup in the
  container still tests Docker DNS, which can fail even when the app works.
- Read `/api/v1/payments/bale/status` after the previous poller releases its
  PostgreSQL lock. Availability requires bot validation and successful polling.
  Check it again after several poll cycles. Check counts of bot validation
  or polling failures without dumping logs, tokens or request URLs.
- Compare DNS results with `dig @194.34.163.53 tapi.bale.ai A` and
  `dig @185.166.104.53 tapi.bale.ai A`. Query the returned in-zone target
  on the same servers if only an alias is returned. Test the public HTTPS
  root with normal certificate verification. Never call a live bot method
  to test payment availability.
- Before a rollback to a version without this fallback, check system DNS
  again. Recreating the older container also loses temporary hosts entries.
  Escalate a failed check instead of assuming online payment is available.

Run `go test ./internal/payment -run Bale -count=1` from backend.
The tests use loopback fixtures, including an authoritative-only CNAME
response, an invalid TLS identity and a lost invoice acknowledgement.
