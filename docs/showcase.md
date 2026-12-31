# SeatSync in the browser

[Back to the project](../README.md) · [How reservations work](architecture.md)

Playwright captured the running Compose application in Edge with fictional users and a temporary database. Desktop and mobile viewports were 1360 × 900 and 390 × 844. Full pages and individual booking sections can extend beyond one screen. Dates, countdowns and receipt codes belong to this demo run.

## From catalogue to screen

![Desktop catalogue featuring Monsoon Letters, Neon Run and The Last Horizon](media/seatsync/catalogue.png)

Choose a screening of **The Last Horizon**. The date selector filters the available start times.

![Date selector and two showtime cards for The Last Horizon](media/seatsync/showtimes.png)

## Two viewers want D5 and D6

The desktop user selects two seats. The map already shows booked seats and another viewer's hold. The selection is local until the server accepts it.

![Desktop selection of D5 and D6 for a total of 500 rupees](media/seatsync/seat-map.png)

Once the hold succeeds, the owner's panel shows the remaining time and the option to confirm or release.

![Active two-seat reservation with a running five-minute countdown](media/seatsync/reservation.png)

A second browser had selected the same pair. It dropped D5 and D6 when the desktop hold arrived. After confirmation, that browser showed the pair as booked and selected E4–E6 instead.

| Competing selection removed | New mobile selection |
|:---:|:---:|
| ![Mobile availability notification with D5 and D6 held](media/seatsync/live-update.png) | ![Mobile seat map with D5 and D6 booked and three seats selected in row E](media/seatsync/mobile.png) |

## Confirmation and history

The confirmation opens **My tickets**. After another purchase and a reload, both receipts remain visible.

![Booking confirmed with the receipt for The Last Horizon](media/seatsync/confirmation.png)

![Two saved tickets for Monsoon Letters and The Last Horizon](media/seatsync/history.png)

## Recovering more than one hold

In a separate screening, the same account held A4–A5 and E6–E8 independently. After reload the user must pick a group before confirming. The application keeps the groups separate.

![Reservation chooser with two recovered groups and no active confirmation action](media/seatsync/recovery.png)
