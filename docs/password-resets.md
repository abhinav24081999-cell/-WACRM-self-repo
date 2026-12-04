# Password resets

Passwords are managed by admins. Nobody resets their own password from a
login screen or email. An admin gives the person a temporary password, and
the person must choose a new one the first time they sign in with it.

## Who can reset whom

| Who resets | Whose password |
| --- | --- |
| Platform owner (deployment owner or a platform operator with the owner role) | Any user: client owners, team members, platform support operators |
| Deployment owner (`WACRM_PLATFORM_ADMIN_USER_ID`) only | Other platform operators with the owner role |
| Workspace owner | Their own workspace's team members (not themselves, not another owner) |

- Nobody can reset their own password with these tools.
- Nobody can reset the deployment owner's password here. Use the Supabase
  dashboard for that account.
- Platform support operators can see users but cannot reset anything.
- Workspace admins, agents and viewers cannot reset passwords.
- A workspace owner cannot reset a team member who is also a platform
  operator. Only the platform can.

## What a reset does

1. WACRM generates a random temporary password and sets it with the Supabase
   admin API.
2. It sets `app_metadata.wacrm_password_reset_required`. Only the service
   role can write app metadata, so the user cannot clear it themselves.
3. It signs the user out everywhere, using
   `public.revoke_user_sessions(uuid)`, which deletes their `auth.sessions`.
   Only the service role can run it.
4. It writes a row to `password_reset_log`, recording who reset whom, which
   workspace and when. The password itself is never stored. Only the service
   role can read the log.
5. The temporary password is shown once, to the admin who reset it, with
   `Cache-Control: no-store`. The admin shares it with the person.

New clients and new team members get the same flag, so their first sign-in
also asks for a new password.

## Forced change on sign-in

While the flag is set, the middleware lets the user reach only:
- `/change-password`;
- `/api/auth/change-password`;
- sign out.

Every other page redirects to `/change-password`. Every other API route
answers 403 with `password_change_required`.

`POST /api/auth/change-password` does three things:
- it works only while the flag is set, so it cannot be used to change a
  password at will;
- it checks the new password (8 to 72 characters) and that the confirmation
  matches;
- it sets the new password and clears the flag in one admin API call.

## Self-service is off

- The login page has no "Forgot password" link.
- `/forgot-password` and `/reset-password` tell the person to ask their admin.
- **Settings → Login & security** no longer has a change-password form.

Known limitation: Supabase's public Auth API still accepts a password-recovery
request, and a signed-in user's own password update, if called directly. These
WACRM screens don't offer either, and neither one lets a user reach anyone
else's account.

## Where it is in the app

- **Platform admin → client details → Users:** every user of that workspace,
  with **Reset password**.
- **Platform admin → Operators:** **Reset password** for each operator.
- **Settings → Members:** the workspace owner sees **Reset password** on each
  team member.
