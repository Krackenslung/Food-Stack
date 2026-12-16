"""Role names and the role groups the endpoints use. Roles come only from the database
(``Users.role`` has no CHECK) and only an admin creates the three counter-side roles: public signup
and Google sign-up always create a ``customer``."""

CUSTOMER = "customer"
STAFF = "staff"
DRIVER = "driver"
ADMIN = "admin"
CASHIER = "cashier"
KIOSK = "kiosk"
MENU_BOARD = "menu_board"

#: Roles that can place an order on someone's behalf at the counter, on a kiosk or on a tablet.
ORDER_ROLES = (CASHIER, KIOSK, STAFF, ADMIN)
#: Roles that run the cashier screen (take cash, open the drawer).
POS_ROLES = (CASHIER, STAFF, ADMIN)
#: Roles that are a physical screen, not a person. Their session is long-lived and revocable.
DEVICE_ROLES = (KIOSK, MENU_BOARD)

#: ``Orders.Channel`` of an order placed by each role.
CHANNEL_OF_ROLE = {CASHIER: "pos", STAFF: "pos", ADMIN: "pos", KIOSK: "kiosk"}
