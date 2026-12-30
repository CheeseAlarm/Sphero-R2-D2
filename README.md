# Astro Remote for iPhone and iPad (paused)

A free, native controller for the Sphero R2-D2 and R2-Q5. Work paused in favour of the web app.

- `DroidKit/`: protocol, activities and a simulated droid. Its tests pass on Linux (`cd DroidKit && swift test`).
- `App/`: SwiftUI screens and Core Bluetooth. **Never compiled**: only checked for syntax, because that needs a Mac. There is no Xcode project yet.

Public domain (CC0). See `LICENSE`.
Protocol facts come from [spherov2](https://github.com/artificial-intelligence-class/spherov2.py),
[spherov2.js](https://github.com/igbopie/spherov2.js) and [freer2](https://github.com/astagi/freer2), all MIT licensed.
