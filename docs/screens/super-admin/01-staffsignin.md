# Platform console · Sign in · flow

Source: `source/flow-sa-01-staffsignin.dc.html` (exact design file; open it beside this note).

## Visible copy and template holes

Skip to sign-in · CONSOLE · Platform · internal · Run the platform. · Every sign-in is logged. · Sign in · Work email · {{e1}} · Password · {{e2}} · Sign in · Demo: type anything as the password. · Enter your 6-digit code · Open your authenticator app for {{em}}. · Code · {{e3}} · Verify code · Use a recovery code · Change email · Demo: 000000 is wrong, 111111 has expired, anything else works. · Use a recovery code · One of the 8 codes you saved when you set up sign-in. Each works once. · Recovery code · {{e3}} · Verify recovery code · Use my authenticator app · Sign-in is paused for 15 minutes · There were 3 codes that didn’t match, so the account is protected for now. It opens again at {{lockT}}, or you can use a recovery code. · Use a recovery code · You’re in · Last sign-in: today 08:02, Lagos, this device. · Open the console

## Screen logic and mock data

In the source file's `<script type="text/x-dc">` block: the shared console shell first, then this screen's data and `renderVals()`.
