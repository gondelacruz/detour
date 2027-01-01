# Deploying Detour (Render + Neon)

A checklist, in the order to do it. The code is the same on your computer and on Render; only the environment differs.

## 1. Commit and push

```
git add -A
git status          # look at the list: no .env, no *.db, no smoke-report.json
git commit -m "Password reset by email, smoke test, deploy notes"
git push
```

Render builds from the push. `climate_cache` and `password_resets` are created on start (the schema files use `IF NOT EXISTS`).

## 2. Environment variables (Render > the service > Environment)

| Variable | Needed for | Notes |
|---|---|---|
| `DATABASE_URL` | everything that is kept | Neon connection string. Without it the SQLite file is rebuilt on every start, so accounts vanish. |
| `ANTHROPIC_API_KEY` | Dar(IA), the helper bars, city guides | Haiku 5.5 unless `DETOUR_AI_MODEL` says otherwise. |
| `DETOUR_AI_CHAT_DAILY_LIMIT`, `DETOUR_AI_PER_PERSON_DAILY`, `DETOUR_AI_DAILY_LIMIT` | what the AI may cost | Optional. AI answers a day for everyone together (default 2000), for one person (150), and for new city guides (200). Past a limit the app answers the scripted way until the next day. With Haiku an answer costs about a tenth of a cent. |
| `SERPAPI_KEY` | live flights, hotels, restaurants | Free plan: 240 searches a month (`SERPAPI_MONTHLY_LIMIT` is the cap Detour keeps). |
| `DETOUR_GEO_CONTACT` | place look-ups | An email address, sent to OpenStreetMap's Nominatim as their rules ask. |
| `CALENDARIFIC_KEY` | public holidays | Optional. |
| `DETOUR_MAIL_FROM` + one of `RESEND_API_KEY` / `BREVO_API_KEY` | password-reset email | See section 3. |
| `DETOUR_PUBLIC_URL` | links in the email | Optional on Render, which provides `RENDER_EXTERNAL_URL`. Set it if you use your own domain. |

## 3. Password-reset email

Render's free plan blocks the SMTP ports, so Detour sends mail over HTTPS through an email service. Pick one:

- **Brevo** (free, 300 a day). Create an account, SMTP & API > API keys > create one, and under Senders add the address you want mail to come from and confirm it. Set `BREVO_API_KEY` and `DETOUR_MAIL_FROM="Detour <that address>"`. Mail "from" a free address such as gmail.com can be sent to spam, because Gmail's rules say only Google may send as Gmail. A domain of your own, verified in Brevo, avoids that.
- **Resend** (free, 100 a day). It only sends to other people from a domain you have verified (adding the DNS records they show). Set `RESEND_API_KEY` and `DETOUR_MAIL_FROM="Detour <no-reply@your-domain>"`. Before the domain is verified, it only mails your own address.
- **On your own computer**: `DETOUR_MAIL_CONSOLE=1` prints the mail to the terminal instead of sending it.

Not set up? Nothing breaks: the log-in screen simply does not show "Forgot password?".

Check it: `python3 tools/smoke_live.py https://YOUR-SERVICE.onrender.com --reset-email you@example.com`, with an address that has an account. The mail should arrive within a minute; look in spam too. Then open the link: it should ask for a new password, sign you in, and the old password should stop working.

## 4. Fill the weather cache (once)

The first "somewhere warm in March" fetches up to 32 places from NASA. To do that ahead of time, from your computer (Render's free plan has no shell), with the same database the site uses:

```
DATABASE_URL='postgres://...' python -m server.climate --warm
```

## 5. Try it

```
python3 tools/smoke_live.py https://YOUR-SERVICE.onrender.com            # about 8 planner messages, no SerpApi searches
python3 tools/smoke_live.py https://YOUR-SERVICE.onrender.com --spend    # plus hotels and restaurants: 2 searches
```

The planner allows 20 messages an hour per address, so leave an hour between runs. It writes `smoke-report.json`: send it back to tune the prompts. Then try by hand in the browser, signed in:

- "what's the weather like in Lisbon in April", "somewhere warm in March"
- "make day 2 lighter" on a saved itinerary, and Accept / Undo
- "cheap restaurants in Porto", then Add to a day
- Forgot password > email > link > new password

## 6. If something is off

| What you see | Likely cause |
|---|---|
| "The AI planner is not set up on this server yet" | `ANTHROPIC_API_KEY` missing; `/api/health` shows `assistant_problem`. |
| No "Forgot password?" on the log-in form | No mail service or no public address: `/api/auth/config` says `{"reset": false}`. |
| Reset says sent, nothing arrives | Look in spam. Render > Logs, search "could not send mail": the service's answer is there (a 403 from Resend usually means the domain is not verified). |
| Weather card says it could not get the data | NASA POWER was unreachable or answered something unexpected. Logs show which; tell me the line. |
| Everything is slow the first time | The free plan was asleep: about a minute. |

## 7. Before real users

The privacy page needs a read-through by someone qualified, plus your name or company and a contact address (it names none yet).
