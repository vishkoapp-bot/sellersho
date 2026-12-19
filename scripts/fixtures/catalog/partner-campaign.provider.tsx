import './composed.provider';

// Test-only backend for the visible clock, edit conflicts and sign-up deltas.
const fetchFixture = window.fetch.bind(window);
const params = new URLSearchParams(location.search);
const scenario = params.get('launch');
const key = 'fixture:launch';
const elapsedKey = 'fixture:launch:elapsed';
// All tabs in a test share the same simulated Tehran day, just like the server.
if (scenario === 'late') localStorage.setItem(elapsedKey, '5');
const settings = () => JSON.parse(localStorage.getItem(key) || '{"durationDays":10,"revision":1}');
let readAttempts = 0;
window.fetch = async (input, options) => {
  const { pathname } = new URL(String(input), location.href);
  const admin = pathname === '/api/v1/admin/settings/partner-campaign';
  if (!admin && pathname !== '/api/v1/public/partner-campaign') return fetchFixture(input, options);
  if (new Headers(options?.headers).has('Authorization') !== admin) return Response.json({}, { status: 403 });
  if (scenario === 'retry' && !readAttempts++) return Response.json({}, { status: 503 });
  let state = settings();
  if (options?.method === 'PUT') {
    const body = JSON.parse(String(options.body));
    if (!admin || Object.keys(body).sort().join(',') !== 'durationDays,revision') return Response.json({}, { status: 400 });
    if (state.revision !== body.revision) return Response.json({}, { status: 409 });
    state = { durationDays: body.durationDays, revision: state.revision + 1 };
    localStorage.setItem(key, JSON.stringify(state));
  }
  return Response.json({
    ...(admin ? state : {}),
    startedAt: '2026-12-19T02:00:00Z',
    endsAt: new Date(Date.parse('2026-12-18T20:30:00Z') + state.durationDays * 86400000).toISOString(),
    daysRemaining: scenario === 'ended' ? 0 : Math.max(0, state.durationDays - Number(localStorage.getItem(elapsedKey))),
    sellerRemaining: scenario === 'empty' ? 0 : 49965, supplierRemaining: 9865,
    sellerUnits: 35, supplierUnits: 135,
  });
};
