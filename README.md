# Wall Relay

[Play Wall Relay](https://jjmata.github.io/wall-relay/) in Quest Browser or choose **Practice** on a phone or computer.

Place two buttons on different walls. Navigate five laser tripwires while alternating six taps. A hit sounds the alarm and sends you back to your last successful button. The clock keeps running.

## On Meta Quest 3 or 3S

1. Choose an open area with a clear route between two walls. Select **Enter room** and allow spatial data if prompted. Stay upright during placement so the course can use your eye height.
2. Look at a wall and point at a clear spot. Pinch or press the trigger to place A. Put B on a different wall at least 1.5 m away. A longer route gives you more room to weave.
3. Once both buttons are in place, the five lasers appear dimmed. Approach A and reach toward it with your fingertip or controller to arm them. Walk, duck and sidestep to reach B, then come back. The targets float in front of the walls.
4. If your headset, tracked hand or controller touches a laser, the alarm sounds and the beams dim. Return to the last lit button and touch it to retry the crossing. That touch does not count toward the six taps.
5. After the sixth tap, check your time and alarm count. Touch A to replay. Hold a pinch or trigger for two seconds to reposition both buttons. Use the Quest menu to exit.

The game starts in passthrough and never starts a room scan. It requests room-scale tracking when available and falls back to local floor tracking. It uses existing wall planes or live WebXR surface hits. A live hit gives a point and surface direction, so choose actual walls rather than cabinets. If neither source is available, check Quest Browser spatial permissions or update Space Setup in the headset settings.

Keep the route clear of furniture, stairs and glass. Stay inside your physical play area. The game does not validate real-world obstacles, and touching a physical wall is unnecessary.

## How the alarm works

The two buttons define the route. The course places two near-vertical beams, two diagonal beams and a transverse beam across that route, independently of the button faces. It clips each line against the floor, ceiling and known wall polygons. When complete wall geometry is unavailable, it uses the local wall hits and limits beam lengths. Narrow routes favor a single opening. Wider routes can alternate sides.

The alarm checks movement since the previous frame against the finite beam segments. It tracks a small volume around the headset, controllers, palms and index fingertips. The torso, legs and untracked hands are outside this first collision model. Room data stays in memory for the session. Only the sound preference is saved locally.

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
