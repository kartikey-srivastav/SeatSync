-- Existing receipts predate durable confirmation tokens.
ALTER TABLE bookings ADD COLUMN confirmation_token uuid,
    ADD CONSTRAINT uk_bookings_confirmation_token UNIQUE (confirmation_token);

ALTER TABLE show_seats ADD CONSTRAINT ck_show_seats_state CHECK (
    (status = 'HELD' AND booking_id IS NULL AND hold_token IS NOT NULL
        AND held_by_user_id IS NOT NULL AND hold_expires_at IS NOT NULL AND hold_size BETWEEN 1 AND 8)
    OR (hold_token IS NULL AND held_by_user_id IS NULL AND hold_expires_at IS NULL AND hold_size = 0
        AND ((status = 'AVAILABLE' AND booking_id IS NULL) OR (status = 'BOOKED' AND booking_id IS NOT NULL)))
);
CREATE INDEX idx_show_seats_active_owner ON show_seats (held_by_user_id, hold_expires_at)
    WHERE status = 'HELD';
