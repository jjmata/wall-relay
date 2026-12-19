# Wall Relay

[Play Wall Relay](https://jjmata.github.io/wall-relay/) in Quest Browser or choose **Practice** on a phone or computer.

Place two virtual buttons on different walls and alternate six taps. The clock starts when you touch A and stops on the final B. This first version focuses on room setup and reaching the two targets. It has no obstacles or time limit.

## On Meta Quest 3 or 3S

1. Pick a clear, level area away from stairs, glass and furniture. Check the route between your two walls. Stay within your Quest boundary and walk at a comfortable pace.
2. Open the game directly in Quest Browser. Choose **Scan room**, then **Enter room**, and allow spatial data. Quest can reuse a saved scan. If no planes appear, the game asks Quest to start Space Setup.
3. Point at a clear spot on a wall and pinch or press the trigger. Place B on another wall, at least 1.5 m from A. Choose spots you can comfortably reach.
4. Reach gently toward A with your index finger or controller. The buttons float in front of the walls. Stop as soon as the tap registers and follow the lit button. Never hit a wall.
5. Touch A after the result to replay. Hold a pinch or trigger for two seconds to place the buttons again. Use the Quest menu to exit.

If two walls are missing, open **Settings → Environment Setup → Space Setup** on Quest and redo the scan, then start a new session. The room scan can be incomplete. The game does not check the route for hazards.

The game uses WebXR plane detection and WebGL 2. It keeps wall geometry in memory during the session. Only the sound preference is saved locally. The game has no analytics or backend.

## Practice

Open the standalone [index.html](./index.html) in a browser and choose **Practice**. Tap or click the lit button, or press A and B. Press R to restart and Esc to leave. Practice uses a fixed illustrated room and requires no spatial permissions.

## Development

Use Node.js 22 or newer. No package installation is needed.

```sh
node --test
node build.mjs
```

Edit the files in [src](./src), rebuild, then commit the generated index.html with the source. The tests exercise wall geometry, timing, and simulated WebXR sessions with hands and controllers. Passthrough, placement and reach still need testing on a physical headset.

The launch page is a standalone file. To publish a release, update index.html on the gh-pages branch with the tested build.
