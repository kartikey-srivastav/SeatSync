INSERT INTO movies (title, genre, runtime_minutes, rating, language, synopsis, poster_theme) VALUES
('The Last Horizon', 'Sci-Fi / Adventure', 148, 'UA 13+', 'English', 'A rescue pilot discovers that the signal guiding humanity home may be coming from tomorrow.', 'violet'),
('Monsoon Letters', 'Romance / Drama', 126, 'U', 'Hindi', 'Two strangers exchange letters during a season of rain and uncover a story their families never finished.', 'rose'),
('Neon Run', 'Action / Thriller', 119, 'UA 16+', 'English', 'A courier has one night to deliver a package that can expose the city’s most powerful syndicate.', 'amber');

WITH cinema AS (
  SELECT CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kolkata' AS local_now
), slots(title, show_time, screen_name) AS (
  VALUES ('The Last Horizon', TIME '11:30', 'Screen 01'),
         ('The Last Horizon', TIME '20:45', 'Screen 01'),
         ('Monsoon Letters', TIME '13:00', 'Screen 03'),
         ('Monsoon Letters', TIME '18:20', 'Screen 03'),
         ('Neon Run', TIME '15:15', 'Screen 02'),
         ('Neon Run', TIME '22:00', 'Screen 02')
)
INSERT INTO showtimes (movie_id, starts_at, venue, screen_name)
SELECT m.id, (c.local_now::date + d.day_offset) + s.show_time,
       'Luma Cinemas · Hyderabad', s.screen_name
FROM slots s JOIN movies m ON m.title = s.title
CROSS JOIN cinema c CROSS JOIN generate_series(0, 13) d(day_offset)
WHERE (c.local_now::date + d.day_offset) + s.show_time > c.local_now;

INSERT INTO show_seats (showtime_id, seat_label, row_label, seat_number, price_amount, status)
SELECT st.id, r.label || n.num, r.label, n.num,
       CASE WHEN r.label <= 'B' THEN 320.00 WHEN r.label <= 'F' THEN 250.00 ELSE 200.00 END,
       'AVAILABLE'
FROM showtimes st
CROSS JOIN (VALUES ('A'), ('B'), ('C'), ('D'), ('E'), ('F'), ('G'), ('H')) r(label)
CROSS JOIN generate_series(1, 10) n(num);
