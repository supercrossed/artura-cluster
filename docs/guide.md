# Guide to every function

The settings page opens from the apps menu on the centre screen. Changes show on the cluster at once and are kept.

- [Reading the cluster](#reading-the-cluster)
- [Setups](#setups) · [Drive modes](#drive-modes) · [Looks](#looks) · [Gauges](#gauges) · [Colours](#colours) · [Engine](#engine) · [Warnings](#warnings) · [Settings](#settings)
- [Adding a value](#adding-a-value)

## Reading the cluster

![Sport](images/sport.png)

| Where | What |
| --- | --- |
| Middle | The revs, the drive mode, the gear and the speed. Next to the gear, [D, S or M](#d-s-and-m). |
| Under the dial | A bar for how much of the engine's power you are using. |
| Left | The panel for this drive mode: trip, performance, tyres, G-force or a list of your own. |
| Right | Four bars and two readouts, all yours to choose. |
| Bottom left | The outside temperature. Blue below 3 °C (37 °F): it may freeze. |
| Bottom right | The time. |

**Colours mean something.** Blue is still warming up, yellow is close to a limit, red is past it: see [Warnings](#warnings).

### Rev counter

![Oil at 140 °F: yellow from 5250, red from 6250, striped from 7200 rpm](images/cold.png)

| Zone | Starts at | Moves with the engine's temperature |
| --- | --- | --- |
| Yellow | 1000 rpm before the redline | Yes, with the redline |
| Red | The redline, 7000 rpm | Yes: 2000 rpm lower up to 25 °C (77 °F) of oil, then up in steps of 250 to the full redline at 77 °C (171 °F) |
| Striped red | The fuel cutoff, 7200 rpm | No |

All three are yours to change under [Engine](#engine).

### Oil and water in the middle

The small marks beside the oil and water bars are the middle of the bar, and the middle is the normal temperature: 220 to 235 °F
(104 to 113 °C) for the oil and 221 to 235 °F (105 to 113 °C) for the water, as reported for a warm B58. Level with the marks is as it should be. Other
engine, other numbers: change them under [Warnings](#warnings).

### Turn signals

![Night: the dash is dimmed, the left turn signal next to the rev counter is at full colour](images/turn-signal.png)

Green arrows left and right of the middle blink with your turn signals, both with the hazard lights. They keep their full colour when the
rest of the dash dims. The car still dims the screen itself at night, and no app can go over that. Switch them off under **Settings, Turn signals next to the
rev counter**.

**BMW's own arrows stay where they are**, at the top of the middle. The cluster draws them over every app, as
[another theme's author found](https://github.com/bimmer-lab/apps/pull/27), so this dash shouldn't cover them, and it can't move them either. In the Track look,
and with shift lights over the round dials, they light up on top of the shift lights. Neither kind of arrow has been checked with this app in a car.

### D, S and M

![D in a plain frame, S in an orange frame, M filled in orange](images/shifter.png)

What the car itself reports: **D** for normal drive, **S** with the shifter pushed over, **M** when you shift by hand. Standing still with no gear
in, the letter takes the gear's place, like P, R and N.

### Cruise control

![Green cruise control icon with the set speed, 65 mph, under the gear](images/cruise.png)

A small icon and the set speed, at the bottom of the middle in every look. **Green**: it holds the speed. **Grey**: it stands by, the set speed
is kept. Nothing: it is off. Switch it off under **Settings, Cruise control under the speed**.

This is the state and the speed the car tells its own cluster to draw. The car doesn't say whether that speed is in mph or km/h: the app takes
yours, and corrects itself once cruise control has held a speed for some seconds.

### Boost

![Full boost: chevrons run up the glowing red bar](images/full-boost.png)

The boost bar goes from neutral over yellow to red as the pressure rises. On the way to full
boost, chevrons run up the bar: slow and faint from 70 %, faster from 82 %, and fast and bright from 92 %, where the bar glows too. Nothing
else moves. The boost row of the Performance panel does the same.

**Full boost** is learnt from your engine. The scale starts at 1.2 bar (17 psi) and grows with the most boost your engine has held. Once the
engine has been near full load it also shrinks to fit, so do one full-throttle run, warm and where it is allowed. Stock engines differ a lot:
tuners give [8 to 11 psi for a B58](https://bmwtuning.co/bmw-b58-stock-turbo-max-boost/), though an M340i owner there saw 20, and
[12 to 13 psi for a B48](https://bmwtuning.co/bmw-b48-max-boost-stock-turbo/). You can also pick a number yourself, under **Engine, Full
boost**. Choosing "Learns your engine" again starts over, for example after a tune.

### Shift lights

They fill up towards the shift point, then everything flashes until the revs fall. **Left to right** is the Artura's way;
**Outside in (GT)** fills from both ends to the middle. The Senna and 750S looks have three whole blocks when they fill left to right, as those cars do. **Engine, Shift lights start** sets where the first one comes on. While
the oil is cold and the redline is lowered, the shift point and the first light move down with it. The Track look always has them; the round dials can have them as a row on top.

### Fuel and range

![The range, and below it the fuel: ten cells from a red E to a blue F, and 64 %](images/fuel-range.png)

The range, and below it the fuel as ten cells from E to F with the level in percent. The cells turn yellow from 20 % and red from 12 %.
Under **Engine, "Fuel and range, bottom left"**:

- **Where not shown already** (default): the range if no gauge shows it, the cells if none of the four bars on the right is the fuel level.
- **Always**: both, in every look.
- **Off**: never.

With "Leave BMW's bottom strip clear" both stand in one line. The percentage needs your tank's size: **Engine, Fuel tank**.

### 48 V battery

![The 48 V battery with its charge and a plus sign while charging](images/battery-48v.png)

For mild hybrids, off by default: **Settings, 48 V battery**. The plus sign means it is charging. This reading is not yet confirmed on a car.

## Setups

![The Setups page](images/page-setups.png)

One tap sets every look, colour, panel and gauge. Units and the engine's data stay as they are.

| Setup | For |
| --- | --- |
| **Artura** | A look for every drive mode, M colours in Sport Plus and Individual. The default. |
| **Track day** | Oil, water and trans temperatures, boost, tyres, GT shift lights; the same in every drive mode. |
| **Canyon** | G-force, boost and temperatures around the Sport dial, GT shift lights. |
| **Drag** | Big speed, power, torque and boost with their peaks. |
| **Road trip** | A calm ring, trip, range and fuel; no shift lights. |
| **Engine watch** | Boost, timing, rail pressure, throttle, volts and four temperatures. |
| **Super Series** | 750S in Eco Pro, Comfort and Sport Individual, 720S in Sport, Senna in Sport Plus. |
| **BMW orange** | Classic orange lighting everywhere. |

| Road trip | BMW orange |
| --- | --- |
| ![Road trip](images/setup-trip.png) | ![BMW orange](images/setup-orange.png) |

**My setup 1 to 3:** change whatever you like, then press **Save here**. Tap the card to bring it back, **Replace** to overwrite it.

## Drive modes

![The Drive modes page](images/page-modes.png)

For each of the five modes: the **[look](#looks)** (Electric, Comfort, Sport, Track, 720S, Senna, 750S or BMW's own), the **colours**, the
**left panel** and the **right panel**. Tap a dial to see it on the cluster for 15 seconds. **Change with the drive mode** can also fix one
look for all modes. **Reset trip and peaks** starts the trip and the peak values again; for the peaks alone, see [Peaks](#peaks).

Left panels: **Trip**, **Performance** (power, torque, boost with peaks), **Tyres** (pressure and temperature of each), **G-force** (a live dot
and the peaks), **My list** (five values of your choice) or **Empty**.

Right panels, for any look: **As the look has it**, **Framed bars** (four upright bars, as in the Artura looks), **Plain bars (750S)**,
**Car (720S)** and **Car (Senna)** (the car with its tyres, as in those looks) or **Empty**. All of them show the same
[gauges](#gauges), so the 750S look can have the Senna's right side, for example.

## Looks

**Electric**, **Comfort**, **Sport** and **Track** follow the Artura. These three follow other McLarens:

| Look | Revs | Middle | Right side |
| --- | --- | --- | --- |
| **720S** | A round orange dial that starts at the bottom and glows up to a white blade | The gear, with the speed lower right | Bars 1 and 2 bow around the car and its tyres, bars 3 and 4 lie below |
| **Senna** | An arched rail across the top with a glow under it | A very large gear, the speed lower right | Bars 1 to 3 are the boxes on the car with their values beside it, bar 4 stands at the edge |
| **750S** | A straight block that grows from the left and turns the numbers under it black | A very large gear on a tray, the speed below it | Four plain upright bars |

![720S](images/look-720s.png)
![Senna](images/look-senna.png)
![750S](images/look-750s.png)

Everything else works as in the other looks: any gauge in any place, any left panel, any colours, the redline and its zones, boost, cruise control,
turn signals, the driver camera and BMW's bottom strip. What differs:

- **The middle:** "As the look has it" is the view above. **Big speed** swaps the speed and the gear.
- **Shift lights:** the Senna and 750S looks always have them, as three blocks when they fill left to right. The 720S's own Sport view has none;
  "Shift lights over the round dials too" adds a row.
- **The drive mode** is named at the bottom right, beside BMW's gear letter.
- **The tyres** are on the right in the 720S and Senna looks, so the left panel is free for something else. The
  [right panel](#drive-modes) can be changed on its own.

The **Super Series** setup uses all three. They have been checked on a PC only, not in a car yet.

## Gauges

![The Gauges page](images/page-gauges.png)

Pick a place on the left, then what it shows. The live value is next to each name, so you can see what your car provides.

| Group | Values |
| --- | --- |
| Temps | Engine oil, Water, Transmission oil ¹, Intake air ¹, Charge air (after the intercooler) ¹, Exhaust after the catalyst ¹, Outside |
| Pressures | Boost ¹, Fuel rail pressure ¹, Oil pressure ¹, Boost asked for ¹, Fuel on the low pressure side ¹, Air pressure ¹ |
| Engine | Power ², Torque, Engine speed, Throttle ¹, Engine load, Ignition timing ¹, 12 V supply ¹, 48 V battery ¹, Oil above minimum ¹ |
| Tyres | Lowest pressure ², Hottest tyre ², Pressure front left, Temp front left, Pressure front right, Temp front right, Pressure rear left, Temp rear left, Pressure rear right, Temp rear right |
| Trip | Range, Fuel level, Fuel in the tank, Speed, Trip distance ², Driving time ², Average speed ² |
| Peaks | Peak cornering g ², Peak power ², Peak torque ², Peak boost ¹, Top speed ², Highest revs ² |
| Driving | Cornering g ², Accelerating g ², Braking g ², xDrive split front : rear ¹ ², Front axle torque ¹, Peak accelerating g ², Peak braking g ², 0-60 mph or 0-100 km/h ², Best sprint ² |
| Tuning | Lambda ¹, Knock retard ¹, Wastegate ¹, Air charge ¹, Ethanol in the fuel ¹, Fuel used now ¹ |

¹ Read from a control unit, only while something shows it. Not every car answers. Boost and transmission temperature use the car's
own signal where there is one.

² Worked out by the app. Power is torque times engine speed, at the crank.

The rest are signals the car sends by itself.

### Oil pressure

Shown above the air outside, like a normal gauge. It turns red under 0.8 bar (12 psi) while the engine runs. That number is this app's choice,
since BMW publishes none, and it knows nothing about the pressure your engine should have at a given speed. **Don't rely on it to protect the
engine**: the car's own oil warning is the one that counts. **Oil above minimum** is the level, not the pressure.

### xDrive split

`40:60` means 40 % of the drive goes to the front wheels and 60 % to the rear. The bar shows the front's share. If the car sends the split
itself, the app shows that. Otherwise it is an estimate: the torque at the transfer case, compared with what the engine gives in
the gear you are in. The estimate uses the gear ratios of BMW's 8-speed automatic and holds its last value for a few seconds, then shows no value, while the engine hardly pulls. Cars
without xDrive have nothing to show.

### Which of these work in your car

The values new in 0.8 (oil pressure, boost asked for, low pressure fuel, charge air, exhaust, oil level, the xDrive split, front axle torque and the
Tuning group) are **not yet confirmed on a car** with this app. Open their group with the engine running: a value your car doesn't have says
"no data from the car". Ethanol needs a car or a tune that measures it.

### Sprint times

**0-60 mph or 0-100 km/h** is the time of the last run, **Best sprint** the shortest since the peaks were reset. It is to 60 mph, or to 100 km/h with
the units on metric. The clock starts as the car leaves a full stop; a run longer than 30 seconds or one with a gap in the car's signal does not count.
It comes from the speed the car sends, so take it as a good estimate, not as a timing box. Only on a closed road.

### Peaks

![The Peaks values with their hold time and the BC button](images/page-peaks.png)

Below the Peaks values. These settings also count for the Performance and G-force panels.

**Peaks are kept for** 5 or 30 seconds, 1, 5, 10 or 30 minutes, or until you reset them (default). With a time, you see the highest value
of that last while: when an old peak runs out, the next highest one takes its place.

**BC button on the stalk clears the peaks.** Tap the button at the end of the turn signal stalk and the peaks start again from the values
now. The trip stays. BMW's own function of the button keeps working too. Press it for about a third of a second: the button is read several times
a second, so a very short tap can be missed.

The car doesn't send this button as a signal, so the app reads it from the body controller or the cluster, as
[BMW's diagnostic files](https://emdzej.github.io/ediabasx-docs-sgbd/sgbd/BDC_G05/) describe it. It is read only while a peak is on the cluster
or this page is open. **Not yet confirmed on a car**: the line under the switch says whether yours reports it.

The peaks also start again when the app restarts. They are not saved.

## Colours

![The Colours page](images/page-colours.png)

25 colour sets, chosen separately for each drive mode: tap a mode at the top, then a set. **Match the look** uses each look's own.
**M Tricolour**, **M Competition** and **M Performance** are the BMW M ones; **BMW orange** is the orange of older BMW clusters, **McLaren orange** is
what the 720S and Senna looks use, with green gauges and green, red and blue shift lights, **Silver & orange** the 750S's, and
**Night red** and **Night green** keep everything dim and in one colour, for night driving. **Purple & gold** has a purple ring, a gold gear and a purple, gold and bronze stripe. **Use in every mode** copies the choice
to all five modes.

![Synthwave with Colour the gauges too: purple bars and frame lines, cyan numbers](images/colour-gauges.png)

**Colour the gauges too** puts the set's own palette on the gauges, the way BMW orange has it: the numbers, the bars
and the frame lines each take another of its colours, from its shift lights, gear and stripe. In **Synthwave** purple
bars and lines with cyan numbers, in **Le Mans** Gulf-blue bars with orange numbers, in **Red** red bars, white numbers
and green lines, in **M Tricolour** light-blue numbers, dark-blue bars and red lines. Teal, Arctic and Black & gold have
only one colour of their own, so they get a second that suits them. Every set changes with the switch. The warning
colours stay as they are, and a gauge colour that would come too close to one is made lighter.

**After dark** picks one set that takes over in every mode while the car's light sensor says it is dark, with its own
**Colour the gauges too**. **Same as by day** keeps each mode's own colours at night. A tap on a set shows it on the cluster
for 15 seconds, also by day.

**Brightness** dims everything. **Brightness in the dark** (70 %) takes over when the car switches to night, on top of the car's own dimming;
100 % leaves it all to the car. The turn signals stay at full colour.

## Engine

![The Engine page](images/page-engine.png)

| Setting | What it does |
| --- | --- |
| Redline | Where the red zone starts; it also sets the end of the rev counter. |
| Yellow zone | Where yellow starts, before the redline. See [Rev counter](#rev-counter). |
| Fuel cutoff, striped red from | Where the stripes start. It moves along when you change the redline. |
| Shift point | How far before the redline the lights flash. |
| Shift lights start | How far before the shift point the first light comes on. Automatic starts them at 62 % of the shift point. |
| Shift lights | Left to right, outside in (GT), or off. |
| Shift lights over the round dials too | Adds the row to the Eco, Comfort and Sport looks. |
| Lower redline while the oil is cold | By up to 2000 rpm, until the oil has 77 °C (171 °F). See [Rev counter](#rev-counter). |
| Power arc under the dial | The bar for how much power you are using. |
| Most power, Most torque | The full scale of their gauges. |
| Full boost | The end of the boost scale: learnt from your engine, or a number of your own. See [Boost](#boost). |
| Full boost animation | The chevrons in the boost bar. |
| Fuel tank | For the fuel percentage. |
| Fuel and range, bottom left | See [above](#fuel-and-range). |

## Warnings

![The Warnings page](images/page-warnings.png)

| Blue while warming up, red tyre on the left | Yellow close to a limit, red past it |
| --- | --- |
| ![Blue water, oil and transmission; one yellow and one red tyre](images/cold.png) | ![Red water, oil and transmission](images/hot.png) |

| Value | Blue below | Yellow from | Red from | Based on |
| --- | --- | --- | --- | --- |
| Engine oil | 77 °C (171 °F) | 120 °C (248 °F) | 130 °C (266 °F) | B58 tuners: [no hard driving below 170 °F, thicker oil for 240 °F and up](https://goracebox.com/blogs/maintenance-guides/bmw-b58-s58-maintenance-guide). M240i owners [saw up to 114 °C on track](https://www.2addicts.com/forums/showthread.php?t=1435926); M2 owners [advise to stay under 132 °C](https://f87.bimmerpost.com/forums/showthread/1734052/what-is-the-safe-oil-and-water-temp-on-track). |
| Water | 70 °C (158 °F) | 113 °C (235 °F) | 117 °C (243 °F) | Normal is [about 105 to 112 °C](https://www.go-parts.com/garage/obd-p0128-bmw-x3-2018-2024-b46-2-0l) on a B46. A B58 owner reports [116 °C as the last normal value, 117 °C as the first alert](https://www.bimmerfest.com/threads/b58-g05-x5-40i-cooling-circuits.1477952/). |
| Transmission oil | 50 °C (122 °F) | 110 °C (230 °F) | 120 °C (248 °F) | A cautious guess. No published limit found for the ZF 8-speed. |
| Intake air | never | 50 °C (122 °F) | 65 °C (149 °F) | A guess. B58 tuners show a [stock torque limit that holds up to 65](https://ecutek.atlassian.net/wiki/spaces/SUPPORT/pages/170557464/B58+Tuning+Guide), without naming the unit. |
| Tyre pressure | | 7 % under the target, or 15 % over | 15 % under | **The car's own target** for each axle, or a pressure you pick. No target known: 2.1 and 1.9 bar (30 and 28 psi). |
| Tyre temperature | 15 °C (59 °F) | 85 °C (185 °F) | 95 °C (203 °F) | A guess for road tyres. |
| Fuel, range | | 20 %, 100 km (62 mi) | 12 %, 60 km (37 mi) | |
| 12 V, 48 V | | 12.2 V, 25 % | 11.8 V, 15 % | |

**Normal from, normal to** set the middle of the oil and water bars, see [above](#oil-and-water-in-the-middle). Nothing turns yellow inside the
normal range, even if you put the red limit close to it.

The car reports temperatures but no limits for them, and none of BMW's own were found, so check them against your engine. Yellow moves
along when you change a red limit. These colours don't replace BMW's warnings.

## Settings

![The Settings page](images/page-settings.png)

| Setting | What it does |
| --- | --- |
| Units, Pressures, Power | US, UK or metric; psi or bar; hp, PS or kW. |
| Clock, Time zone | 12 or 24 hours. The car's clock runs on UTC, so pick your zone. |
| The middle | **Big speed**, **Big gear**, or as the look has it. **Power meter**: a round gauge of the engine's load around the speed. **Shift focus**: a very large gear with the shift lights over it. **Minimal**: the speed and the gear with nothing around them: no frame lines, drive mode name or gearbox programme. The gauges on the sides stay. |
| Rev needle | How the needle follows the revs. **Quick** has the least delay, **Smooth** is the calmest, **Balanced** is in between. It changes at once, so you can compare them with the engine running. |
| Updates a second | 30 is the default, and the most the cluster takes. Choose fewer if it ever flickers or drops out. The rev counter moves at every frame of the display either way. |
| Needle sweep at the start | The needle runs to the end and back once when the car starts. |
| Turn signals next to the rev counter | See [Turn signals](#turn-signals). |
| Cruise control under the speed | See [Cruise control](#cruise-control). |
| 48 V battery | For mild hybrids. |
| Swap left and right in G-force | If the dot moves the wrong way. |
| Leave room for the driver camera | Keeps the top middle free. |
| Leave BMW's bottom strip clear | BMW's own line at the bottom stays visible. |
| Hide BMW's gear letter | Covers BMW's small gear letter at the bottom right. Off by default, because some cars then draw a black box over the right side of the dash. If yours does, turn it off again; the box should go at the next gear change. Does nothing while BMW's bottom strip is left clear. Not tried in a car with this app yet. |
| Start with the car | Off: only after you open the app. |
| Demo data | A made-up drive, for a parked car. |

## Adding a value

1. A control-unit read needs an entry in `config.units` in [app.json](../apps/artura_cluster/app.json). A signal needs a line in `_signals()` in
   [feed.js](../apps/artura_cluster/feed.js). Only read requests can be sent; the kit refuses everything else.
2. Add a line to `LIST` in [gauges.js](../apps/artura_cluster/gauges.js) with its name, icon, range and limits. The settings page and every
   gauge then offer it.
3. Run `node test/run.js`.
