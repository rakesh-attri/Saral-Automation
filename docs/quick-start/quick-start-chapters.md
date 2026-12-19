# Quick start video: chapters

Video: [quick-start.mp4](quick-start.mp4) (1920x1080, chapters embedded). Short clip:
[how-to-add-a-step.mp4](how-to-add-a-step.mp4).

| Time | Chapter |
| ---- | ------- |
| 00:02 | The Setup guide |
| 00:07 | Create a project |
| 00:17 | Connect to Salesforce |
| 00:35 | Test the connection |
| 00:48 | Sync Metadata |
| 01:00 | Record your first test |
| 01:07 | Launch the Saral Recorder |
| 01:48 | Set value: Quick add |
| 02:02 | Assert value |
| 02:14 | Record Company and Status |
| 02:37 | Open in Recorder: the step card |
| 02:53 | Add a step from the Step Library |
| 03:06 | Move and delete a step |
| 03:15 | Save the test |
| 03:18 | Run the test |
| 03:29 | Run from here |
| 03:52 | Open the Run report |
| 04:11 | The Help menu |
| 04:26 | Done |

Rebuild: `npx playwright test -c scripts/video/playwright.config.ts`, then
`node scripts/video/compose.mjs` (records against the Dev org; see the header of
`scripts/video/quick-start.video.ts`).
