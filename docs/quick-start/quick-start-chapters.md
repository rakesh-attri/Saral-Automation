# Quick start video: chapters

Video: [quick-start.mp4](quick-start.mp4) (1920x1080, chapters embedded). Short clip:
[how-to-add-a-step.mp4](how-to-add-a-step.mp4).

| Time | Chapter |
| ---- | ------- |
| 00:02 | Create a project |
| 00:12 | Add a connection |
| 00:30 | Test the connection |
| 00:43 | Sync Metadata |
| 01:00 | Find Lead fields |
| 01:09 | New Test |
| 01:33 | Launch the Saral Recorder |
| 02:11 | Record Last Name |
| 02:26 | Record Company and Status |
| 02:50 | Add an assertion |
| 03:18 | Add a step from the Step Library |
| 03:30 | Move, disable and delete a step |
| 03:44 | Save the test |
| 03:47 | Run the test |
| 04:52 | Open the Run report |
| 05:09 | Done |

Rebuild: `npx playwright test -c scripts/video/playwright.config.ts`, then
`node scripts/video/compose.mjs` (records against the Dev org; see the header of
`scripts/video/quick-start.video.ts`).
