# Artura Cluster

An instrument cluster for BMW iDrive 7 cars, modelled on the McLaren Artura's display. Every drive mode has its own look,
any gauge can show any of 60 values from the car, and one tap switches between whole setups.

![Sport Plus: a rev strip and shift lights across the top, the gear in the middle, tyres on the left](docs/images/sport-plus.png)

> **Tested in one car so far.** 0.4.1 was driven and works. What 0.5 to 0.8 add (colour sets, colours after dark, three
> new middles, the 720S, Senna and 750S looks, the choice of right panel, oil pressure, the xDrive split and other new values)
> was only checked on a PC with simulated signals. Try it parked first, and see [what is not confirmed](#what-is-not-confirmed).

**[Install](docs/install.md)** · **[Guide to every function](docs/guide.md)** · [Try it on a PC](#try-it-on-a-pc)

## Install

Store source to add:

```
supercrossed/artura-cluster
```

Needs a BMW with iDrive 7, the fully digital cluster and the community **mgu Store** on the head unit. Parked, ignition on:

1. In the Store, install **Cluster Render** (source `robertnisipeanu/idrive-apps`).
2. Turn off any other app that draws on the cluster, such as Cluster Themes. Two cluster apps draw over each other.
3. In the Store: **Settings, Add source**, enter **`supercrossed/artura-cluster`**.
4. Install **Artura Cluster**. The Store builds it on the car from this repository.
5. Open it once from the apps menu. From then on it starts with the car.

Then set it up for your car (time zone, units, redline): see the [full install guide](docs/install.md).

## A look for every drive mode

| Eco Pro | Comfort |
| --- | --- |
| ![Eco Pro: a broad teal band and big speed](docs/images/eco.png) | ![Comfort: a thin white ring and big speed](docs/images/comfort.png) |
| **Sport** | **Sport Individual** |
| ![Sport: a comet rev counter and a big orange gear](docs/images/sport.png) | ![Sport Individual: the race dash in M red with a G-force panel](docs/images/individual.png) |

These are the defaults. Each mode can have any look, any of 25 colour sets (three in BMW M colours) and any left and right panel,
or keep BMW's own cluster. One set can take over after dark, and a switch gives the gauges the set's colours too.

### After the 720S, the Senna and the 750S

| 720S | Senna |
| --- | --- |
| ![720S: an orange glowing dial with the gear in the middle and the speed lower right](docs/images/look-720s.png) | ![Senna: an arched rev rail with three shift blocks, a very large gear and the car with its tyres](docs/images/look-senna.png) |
| **750S** | |
| ![750S: a straight white rev block with black numbers under it, the gear on a tray](docs/images/look-750s.png) | Pick them per drive mode, or tap the **Super Series** setup for all three. [What each one changes](docs/guide.md#looks) |

### Mix and match

The look, the colours, the left panel and the right panel are four separate choices for each drive mode.

| 750S with the Senna's right side | Senna with framed bars |
| --- | --- |
| ![750S rev block and gear, with the Senna's car, tyres and gauges on the right](docs/images/mix-750s-senna.png) | ![Senna rev rail and gear, G-force on the left, four framed bars on the right](docs/images/mix-senna-bars.png) |
| **Track in M colours with the 720S's right side** | **720S with the 750S's plain bars** |
| ![Track look in M blue, with the 720S's curved gauges round the car on the right](docs/images/mix-track-720s.png) | ![720S dial, a list of values on the left, four plain bars on the right](docs/images/mix-720s-plain.png) |

![The Drive modes page: look, colours, left panel and right panel for each mode](docs/images/page-modes.png)

These pictures have **Hide BMW's gear letter** switched on; it is [off by default](docs/guide.md#settings). [All the panels](docs/guide.md#drive-modes)

## One-tap setups

| Track day | Canyon |
| --- | --- |
| ![Track day: oil, water, trans, boost, tyres and GT shift lights](docs/images/setup-track.png) | ![Canyon: G-force and temperatures around the Sport dial](docs/images/setup-canyon.png) |
| **Drag** | **Engine watch** |
| ![Drag: big speed, power, torque and boost with peaks](docs/images/setup-drag.png) | ![Engine watch: timing, rail pressure, throttle and volts](docs/images/setup-watch.png) |

Plus Artura, Road trip, Super Series and BMW orange. Change anything afterwards and keep it as one of three setups of your own.

![The Setups page on the centre screen](docs/images/page-setups.png)

## Colours that mean something

![Full boost in Sport: chevrons run up the red boost bar, water and oil are yellow](docs/images/full-boost.png)

- **Revs** turn yellow 1000 rpm before the redline and striped red past the fuel cutoff. While the oil is cold, yellow and red start
  lower and move up as it warms.
- **Temperatures** are M blue while they warm up, then yellow and red towards their limits. Oil and water sit in
  the middle of their bars when they are normal. All limits are yours to change.
- **Tyres** turn yellow and red against the pressures the car itself asks for.
- **Boost** goes from neutral to red on the way up. The scale learns the most your engine makes, and chevrons
  run up the bar, faster the closer you get to it.
- **D, S or M** next to the gear, as the car reports it.
- **Turn signals** light up left and right of the middle, at full colour even when the dash dims at night.
- **Fuel** as a row of cells from E to F, under the range.
- **Cruise control** under the speed: green while it holds the speed, grey while it stands by.

[All limits and where they come from](docs/guide.md#warnings)

## How it stays smooth

- **The cluster moves the needles, not the app.** A new value goes out as one small message, "glide from where you are to
  here", and the cluster plays it at its own frame rate. It is the method of
  [bimmer-lab/apps#41](https://github.com/bimmer-lab/apps/pull/41).
- **The rev counter never waits.** The car sends the revs only 10 to 20 times a second. The app asks for them in between as
  well, and gives the cluster a short path in time instead of a value, so the needle moves at every frame the display draws,
  also when a value comes late.
- **Quick, but not nervous.** The car's values come a little early or late, and some are 10 to 50 rpm off when the engine works
  hard. So the app tracks the revs and how fast they change, passes over small strays, and believes a shift at once. The needle's speed
  never changes suddenly. In a model fed with the revs of a video from a car, the needle twitches about a fifth as much as in
  0.4.0, with 10 to 20 ms more delay. [Rev needle](docs/guide.md#settings) makes it quicker or smoother.
- **The shift lights keep up with the needle.** They fill along the same path in time, so they don't trail it. The flash at the shift point
  is one message; the cluster keeps the time, so it is even.
- **A change of drive mode doesn't disturb the needle.** The new look goes on with the motion of the one before.
- **Little lag.** Everything else goes out up to 30 times a second and glides until just after the next value is due.
- **Little traffic.** On the bench, a hard demo drive took about 30 messages a second on average and 75 at most. A parked car
  sends almost nothing. The artwork is sent once; after that only the parts that change.
- **Fallbacks.** If Cluster Render drops out twice within a minute, the app slows to 20 updates a second. If it refuses
  animations, the needles move in steps instead of stopping.

## Try it on a PC

```
node bench/server.js        # then open http://localhost:8090
node test/run.js            # 64 checks; run the bench once first, it builds the app
```

Needs Node and Python 3. The page shows the cluster, the drive modes, sliders for the car's values, and the settings page, which
you can click. It restarts by itself when a file in `apps/` changes. `BENCH_NODE` runs the app on another Node version.

**Never install the package the bench leaves in `dist/`**: it contains a placeholder instead of BMW's SDK. The Store builds the
real one on the car.

## What is not confirmed

- **The colours after dark** switch with the car's light sensor, the same signal as the night dimming, which is not confirmed either.
- **How many frames a second the cluster draws.** In that video it looks like about 25 for the needle. No app can be smoother than that.
- **Turn signals and night dimming** use the signals the car sends to its own systems. BMW's own arrows should stay visible
  [on top of the dash](docs/guide.md#turn-signals), as they do with other cluster apps.
- **The 48 V battery reading.** A car that doesn't answer shows "NO DATA".
- **Oil pressure, the xDrive split and the other new values of 0.8.** They are read the way BMW's diagnostic files and other projects
  describe it, but not yet confirmed on a car with this app. What yours doesn't answer shows "no data from the car" on the Gauges page. The red
  zone of the oil pressure, under 0.8 bar with the engine running, is a choice of this app, not a limit from BMW: the car's own oil warning counts.
- **Cruise control** uses the signals the car sends for its own cluster. One of the two is reported to work on an X4 M by another project;
  neither was tested with this app.
- **The BC button on the stalk**, which clears the peaks: read as BMW's diagnostic files describe it. [The Peaks page](docs/guide.md#peaks) says
  whether your car reports it.
- **Transmission temperature** was read this way on a G22 with the 8-speed ZF; other gearboxes may not answer.
- **Full M cars** (M3, M5, X3 M and so on) have no Sport Individual in their menus, so on those the app follows the engine setting in M Setup:
  Efficient, Sport or Sport Plus. Every other BMW reports Sport Individual and the app shows it. Neither is tested here on a car.
- **The temperature limits.** The car gives none, and BMW publishes none; the defaults are what
  [owners and tuners report](docs/guide.md#warnings).
- **Left and right in the G-force panel** may be swapped; there is a switch for it.

## Changing it

[feed.js](apps/artura_cluster/feed.js) reads the car, [gauges.js](apps/artura_cluster/gauges.js) lists the values,
[styles.js](apps/artura_cluster/styles.js) has the colours and setups, [scene.js](apps/artura_cluster/scene.js) and
[shaders.js](apps/artura_cluster/shaders.js) draw the looks. [The guide](docs/guide.md#adding-a-value) says how to add a value.

## Where the design comes from

Drawn from scratch after photographs and descriptions of the Artura's display:
[Goodwood](https://www.goodwood.com/grr/car-reviews/mclaren/artura/),
[CarExpert](https://www.carexpert.com.au/car-reviews/2025-mclaren-artura-review-quick-drive),
[Auto Express](https://www.autoexpress.co.uk/mclaren/artura/358208/mclaren-artura-review),
[Jalopnik](https://jalopnik.com/hello-to-the-mclaren-arturas-alien-hand-pods-1846291547) and the
[owner's manual](https://www.manualslib.com/manual/2798097/Mclaren-Artura.html).

The other three looks follow photographs of those cars' displays in the same way, without McLaren's logos: the 720S in Sport
([Supervettura](https://www.supervettura.com/blobs/Cars/145/2f5de5f6-b7da-440e-acfd-84df93ce4028.jpg)), the Senna in Track and Race
([Auto Express](https://www.autoexpress.co.uk/103841/new-mclaren-senna-2018-review-pictures)) and the 750S in Track
([Stratstone](https://www.stratstone.com/-/media/stratstone/mclaren/car-models/750s/mclaren-750s-dials-720x405px.ashx) shows its Sport view), with
McLaren's [Super Series handbook](https://mclaren-web.s3.eu-west-2.amazonaws.com/files/US-English.pdf) for what the parts mean. The real 720S and
Senna share most of their graphics; each look here takes a different view of theirs.

Built on [cauliflowermossgrape's App Kit](https://github.com/cauliflowermossgrape/idrive7-apps) and
[robertnisipeanu's Cluster Render](https://github.com/robertnisipeanu/idrive-apps), with ideas from
[bimmer-lab/apps](https://github.com/bimmer-lab/apps).

A hobby project, not made, approved or sponsored by McLaren or BMW. It uses no logos or fonts of theirs.

## Licence

[MIT](LICENSE). Third-party parts: [NOTICE](apps/artura_cluster/NOTICE).
