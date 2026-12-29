DO $$ BEGIN
 IF airlinerra_game.section9_capture_approved_delivery_position_v1(NULL,NULL) IS DISTINCT FROM ARRAY[1,2,3,7] OR airlinerra_game.section9_sync_approved_delivery_positions_v1(10) IS DISTINCT FROM ARRAY[1,2,3,7] OR airlinerra_game.section9_owned_aircraft_delivery_position_preview_v1(NULL,NULL) IS DISTINCT FROM ARRAY[1,2,3,7] THEN RAISE EXCEPTION 'Delivery eligibility regression'; END IF;
 RAISE NOTICE 'PASS: legacy and V2 cash, recorded private lease after authorization expiry, rejection of mismatched provenance, unpublished cash, unapproved inspection and published V2 lease';
END $$;
