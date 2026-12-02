SELECT set_config('airlinerra.dispatch_flight_ids',
 '11111111-1111-4111-8111-111111111111:'||current_date||':1,'||
 '11111111-1111-4111-8111-111111111112:'||current_date||':1',false);
\ir ../../server/sql/section9_dispatch_readiness_diagnostic.sql
