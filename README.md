# Astro Remote

A free web app that controls Sphero's R2-D2 and R2-Q5, for people whose droid outlived its official app.
No payment, ads, account, tracking or installation. Public domain.

> **Status:** tested against a simulated droid that speaks the published protocol. It has connected to a real droid from Edge on Windows; the rest is not yet confirmed on one.

## Open it

| Device | Browser |
| --- | --- |
| iPhone, iPad | [Bluefy](https://apps.apple.com/app/id1492822055) (free). Safari and Chrome on iOS have no Web Bluetooth. |
| Android, Windows, Mac, ChromeOS | Chrome or Edge |

Set the droid on its charger for a moment to wake it, then press **Connect my droid**. A droid connects to one device at a time. No droid nearby? Press **Try demo mode**.

## What it does

- **Drive:** stick, tilt or keyboard; aiming, boost, speed limit, dome, two or three legs, waddle, speed and distance.
- **Reactions:** all 51 built-in performances, 381 sounds with search, every light.
- **Draw and drive, Straight line:** follows a route using the droid's position sensor. Routes can be saved.
- **Patrol:** wanders, turns away from bumps, chatters.
- **Watch with me:** reacts to a film's loud and quiet moments, and replays reactions you placed.
- **Talk:** spoken or typed orders, and simple chat.
- **Explore a starship:** look around an invented ship while the dome turns with you.
- **Lab:** build your own routines.

Differences from the original Sphero app: it recognised three particular films by their sound, and this app does not. Reactions to a scene
have to be placed once by hand. Its film ship and firmware updates are not included either.

## Work on it

Plain JavaScript, no build step and no dependencies.

```
npm start    # http://localhost:8000 (Bluetooth also works on localhost)
npm test     # needs Node 22
```

- `src/core/`: protocol, droid, activities, simulator. No browser needed.
- `src/bluetooth.js`: connection and reconnection.
- `src/ui/`: one file per screen.

A paused native iPhone version is on the `native-ios` branch.

## License

[CC0 1.0](LICENSE): do anything you like with it, without asking. See [third-party notices](THIRD-PARTY-NOTICES.md) for the projects that
worked out the protocol.

An independent project, not made or endorsed by Sphero, Lucasfilm or Disney. Product names belong to their owners and are used only to say
which droids work with it.
