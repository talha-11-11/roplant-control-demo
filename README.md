# RO Plant Control (v1.0.0)

Monitor and run an RO water plant from the phone: live process diagram, readings, Auto / Off / Manual, emergency stop, machine switches, alarms with WhatsApp alerts, reports and logins.

Developed by **PokitBio**: [pokitbio.com](https://pokitbio.com)

## Demo mode (default)

The plant is simulated on the server, so every phone sees and controls the same plant. Tanks fill and empty, Auto mode starts and stops the RO, membranes flush when the pure tank is full, and alarms fire.

| Login | PIN | Can do |
|---|---|---|
| owner | 5791 | Everything: control, settings, logins, demo tools |
| operator | 3862 | Control the plant (modes, machines, flush, emergency stop) |
| viewer | 4927 | View only |

The owner's **Demo tools** card (Live tab) makes faults happen: raw tank empty, high TDS, phase failure, membrane pressure high.

## Screens

- **Live**: process diagram (raw tank → feed pump → sand/carbon filters → cartridge → high-pressure pump → membranes → UV → ozone → pure tank) with flowing water, tank levels, plant mode, emergency stop, flush now, 9 live readings, water made today, pump hours, cartridge and membrane-cleaning countdowns, latest alerts.
- **Machines**: feed pump, high-pressure pump, dosing pumps 1–3, flushing valve, UV, ozone. Switchable in Manual mode, with safety cut-offs.
- **Alerts**: every alarm, command and login, with who did it.
- **Reports**: water produced per day, TDS chart, tank level chart (24 h / 7 days), summary.
- **Account**: plant settings (tank levels, TDS and pressure limits, flush time, maintenance dates, WhatsApp numbers), logins (add / disable), change PIN.

## Safety cut-offs (always on)

High-pressure pump only with the feed pump · pumps stop when the raw tank is low · RO stops above the membrane pressure or TDS limit · dosing only with water flowing · emergency stop locks everything until reset. The panel's own switches keep working without internet.

## Live mode: connecting the real plant

Set `DEVICE_KEY` (a long random text) on Render. The 4G PLC gateway (e.g. WECON V-Box / Flexem FBox reading the Mitsubishi PLC over Modbus) then:

1. `POST /api/device/push` with header `x-device-key: <DEVICE_KEY>` every 5–10 seconds, body:
   `{"raw":62,"pure":80,"tds":158,"ph":7.1,"feedP":2.8,"hp":10.5,"wp":9.8,"pf":54,"wf":30,"volt":408,"amp":11,"prodLitres":6400,"on":{"feed":true,"ro":true,"d1":true,"d2":true,"d3":true,"flush":false,"uv":true,"oz":true}}`
2. The reply carries `commands` from the phones (mode, toggle, flush, estop) for the gateway to write to the PLC. `GET /api/device/commands` returns them too.

While the gateway pushes, the app shows the real plant ("Live · 4G gateway"). If it stops for 2 minutes the app logs an alert and falls back to the simulation.

## Hosting (Render + Neon)

1. **Neon**: create a project, copy the connection string.
2. **GitHub**: upload all files of this folder (package.json at the top level).
3. **Render** → New → Web Service → the repo · Build `npm install` · Start `npm start`.
   Environment: `DATABASE_URL` = Neon string, `SECRET` = long random text, optional `DEVICE_KEY`.
4. Open the onrender.com link and log in.

Without `DATABASE_URL` the app saves to `data/db.json` (good for testing on a laptop: `npm install`, then `npm start`, then open http://localhost:3000).

## Keep-awake

On Render's free plan the server pings its own `/health` every 10 minutes so it does not sleep. Set `KEEP_AWAKE=false` to turn it off.

© PokitBio, pokitbio.com
