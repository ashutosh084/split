# Split — API Route Reference

The backend API is built with Hono.js on Cloudflare Workers and exposed under `/api/*`.

## 1. Authentication & Session Handling

- Authentication uses **JWT** signed with HS256 using `JWT_SECRET`.
- Tokens are sent to the client as an HTTP-only, SameSite cookie named `auth_token`.
- Frontend API calls use `credentials: "include"`.

---

## 2. Route Endpoints Summary

### Auth Routes (`/api/auth`)
| Method | Endpoint | Auth Required | Description |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/auth/register` | No | Creates new user account. Returns `{ message: "Registration successful. Awaiting admin approval." }` (or auto-approves if first user). |
| `POST` | `/api/auth/login` | No | Validates credentials & approval status. Sets `auth_token` cookie and returns user profile. |
| `POST` | `/api/auth/logout` | No | Clears `auth_token` cookie. |
| `GET` | `/api/auth/me` | Yes | Returns current authenticated user profile. |

### Admin Routes (`/api/admin`)
*(Protected: Requires `is_admin = 1`)*
| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/api/admin/users/pending` | Lists all users where `is_approved = 0`. |
| `PATCH` | `/api/admin/users/:id/approve` | Approves a user (`is_approved = 1`). |
| `DELETE` | `/api/admin/users/:id` | Rejects/deletes a pending or existing user. |

### Friends & Friend Requests (`/api/friends`)
| Method | Endpoint | Auth | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/friends` | Yes | Returns list of mutual friends. |
| `GET` | `/api/friends/requests` | Yes | Returns incoming and outgoing friend requests. |
| `POST` | `/api/friends/request` | Yes | Sends a friend request to a user by email/username/ID. |
| `POST` | `/api/friends/requests/:id/accept` | Yes | Accepts friend request & inserts mutual `Friends` record. |
| `POST` | `/api/friends/requests/:id/reject` | Yes | Rejects friend request. |

### Expenses & Settlements (`/api/expenses`)
| Method | Endpoint | Auth | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/expenses` | Yes | Lists recent expenses involving the user (with splits and tags). |
| `POST` | `/api/expenses` | Yes | Creates an expense + splits + tags in a D1 batch transaction. |
| `POST` | `/api/expenses/bulk` | Yes | Bulk creates multiple expenses in one go. |
| `PATCH` | `/api/expenses/:id/settle` | Yes | Marks a specific user's split on an expense as paid. |
| `POST` | `/api/expenses/:id/request-settle` | Yes | Debtor requests settlement confirmation from payer. |
| `DELETE` | `/api/expenses/:id` | Yes | Deletes an expense (payer only). |

### Groups (`/api/groups`)
| Method | Endpoint | Auth | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/groups` | Yes | Returns groups the user belongs to. |
| `POST` | `/api/groups` | Yes | Creates a new group and adds members. |
| `GET` | `/api/groups/:id` | Yes | Returns group details, members, and group expenses. |
| `POST` | `/api/groups/:id/members` | Yes | Adds a member to an existing group. |
| `DELETE` | `/api/groups/:id/members/:userId` | Yes | Removes a member from the group. |

### User Profile & Analytics (`/api/users`)
| Method | Endpoint | Auth | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/users/search?q=...` | Yes | Search users by username or email for adding friends. |
| `GET` | `/api/users/me/dashboard` | Yes | Returns aggregate stats (Total Spent, Lent, Owed, recent activity). |
| `GET` | `/api/users/me/tags` | Yes | Returns spending breakdown aggregated by category tags. |
