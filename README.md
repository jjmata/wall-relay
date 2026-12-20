# Wall Relay

[Play Wall Relay](https://jjmata.github.io/wall-relay/) in Quest Browser or choose **Practice** on a phone or computer.

Place two buttons on different walls. Dodge up to ten laser tripwires while alternating six taps. A hit sounds the alarm and sends you back to your last successful button. The clock keeps running.

## On Meta Quest 3 or 3S

1. Select **Enter room** and allow spatial data if prompted. Look for **Unbounded** beside the placement prompt. Stay upright during placement so the course can use your eye height.
2. Look at a wall and point at a clear spot. Pinch or press the trigger to place A. Put B on a different wall at least 1.5 m away. A longer route gives you more room to weave.
3. The preview starts with five dim lasers. Flick either controller’s thumbstick **up** to add one or **down** to remove one. Let the stick return to center between changes. Choose zero for a buttons-only relay or up to ten for a denser course.
4. Reach toward A with your fingertip or controller to start. The count locks during the run. Walk, duck and sidestep to reach B, then come back.
5. If your headset, tracked hand or controller touches a laser, the alarm sounds and the beams dim. Return to the last lit button and touch it to retry the crossing. That touch does not count toward the six taps.
6. After the sixth tap, check your time and alarm count. Touch A to replay or flick a thumbstick to adjust the next run without moving the buttons. Hold a pinch or trigger for two seconds to reposition both buttons. Use the Quest menu to exit.

## Moving around the room

The game starts in passthrough and requests WebXR `unbounded` tracking for this session. It uses `local-floor` to align the height of walls and lasers. **Local floor** in the placement prompt means the browser could not provide floor-aligned unbounded tracking. Quest may enforce its usual boundary or show system warnings. The game never changes headset settings or starts a room scan.

Aim at a visible, reachable wall. The game uses existing wall planes or live WebXR surface hits, ignoring virtual dividers labeled by Quest. A live hit supplies a point and surface direction, so check the preview is on a wall. If no wall appears, check spatial data permissions in Quest Browser or update Space Setup in the headset settings.

You can walk around furniture and choose a different route on each crossing. When Quest supplies labeled surfaces such as a table or couch, the game favors openings on the clearer side. Changing the count leaves the other beams in place. A tracking origin reset clears the course.

Check your route before arming. Furniture information can be incomplete or out of date. The game cannot detect every obstacle or warn you about collisions. Keep clear of stairs and glass. Rearrange furniture between rounds with the headset off.

## How the alarm works

The two buttons define the route. The default course has two near-vertical beams, two diagonals and one transverse beam. Before touching A, follow the dim beams with your gaze and pause briefly on the walls and ceiling. The preview counts how many ends have sockets. You can start at any count.

Each end uses the nearest intersection with a reported room polygon or scene mesh. Floor tracking supplies ground level. During preview the game also requests surface hits and checks for consistent depth readings along the unmounted beams. Three stable observations can fit a socket even when Quest has no room map. Light fades at unmeasured ends. Touching A locks the layout for the round.

The preview shows which measurements are available for hiding virtual objects behind real ones.

- **Live depth** checks each eye against current depth readings. A person or piece of furniture closer than the beam can hide it. A beam passing in front remains visible.
- **Room only** uses mapped surfaces, which may miss people and moved furniture.
- **No depth** means the game has no surface data to hide the lasers. Floor tracking and individual hit tests can still place sockets.

Occlusion affects visibility. A beam hidden from your viewpoint can still trip the alarm. The dim outer tips of unfitted beams are excluded.

The alarm checks movement since the previous frame against the finite beam segments. It tracks a small volume around the headset, controllers, palms and index fingertips. The torso, legs and untracked hands are outside this first collision model.

## Analytics and room data

The published GitHub Pages site uses the Wall Relay web stream in the Astra Games Google Analytics property for standard web analytics. Local builds and forks skip the tag. The game keeps the sound preference in local storage. Room measurements, depth samples and headset, hand and controller poses stay in memory for the session and are never passed to Analytics.

## Practice

On screen, tap A and steer the pointer or drag a finger around the red lines to B. The pointer uses the illustrated two-dimensional course. Touching a line trips the alarm. The A and B keys also allow button-only practice. Press R to restart or Esc to leave.

## Development

Use Node.js 22 or newer. No package installation is needed.

```sh
node --test
node build.mjs
```

Edit [src](./src), rebuild, then commit the generated index.html with the source. Tests exercise wall placement, beam geometry, simulated routes and WebXR sessions. Test new builds on physical Quest hardware for tracking accuracy and comfort.

The standalone index.html on the gh-pages branch is the GitHub Pages release. Update it with the tested build to publish.
