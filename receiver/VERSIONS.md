# TV player versions

`index.html` in this folder is the fixed address registered with Google Cast. It is the version folder's `index.html` with its three file paths pointing to that folder.

Live version: v3

To release, add a complete new folder, publish it and check it. Then, in a second commit, change `v1` to the new folder in all three paths in `index.html` and update this file. To roll back, change the three paths back. All three must name the same folder. Never edit a version folder after release. Keep at least the last two good versions. GitHub Pages lets pages be cached for 10 minutes, so allow at least that long for a change to reach TVs.

## v3, 27 December 2026

TV test: not tested on a TV from this address yet.

Source: PhoneBeam commit 035d2dd228796363e4ba5bd9b1b1027d106aa64c.

SHA-256:

```
b1540fe53d65f114c9865ad838e46eb6812e494a2ebbcc261ad81d76274b2615  index.html
b24679bda01bfee2e4d8d58471023d455082b1061ca54754b4967561d6b73cb9  playout.js
a7ec9b593955ef10e74b7d6e57114afff69c06f8a53990b3792d8d222c292a66  receiver.js
4c91b8d155094ccdfc5c9b4c82b70e64f15514ddc1b4abf383a13bc92239b4dd  screen.css
```

## v2, 24 December 2026

TV test: not tested on a TV from this address yet.

Source: PhoneBeam commit 0f307af5a2686acfa394e7fe3e76fc0cc0fc0a93.

SHA-256:

```
b1540fe53d65f114c9865ad838e46eb6812e494a2ebbcc261ad81d76274b2615  index.html
b24679bda01bfee2e4d8d58471023d455082b1061ca54754b4967561d6b73cb9  playout.js
24da4de00fb14d0019d8beddce71203d9e0f075759c15c1e8b0a290c7709f916  receiver.js
4c91b8d155094ccdfc5c9b4c82b70e64f15514ddc1b4abf383a13bc92239b4dd  screen.css
```

## v1, 22 December 2026

TV test: these files passed a 20 minute Low delay test on a Sony BRAVIA on 22 December 2026, with no stalls, no frame gaps and under 1 second of lost progress. That test loaded them from a local web server. Playback from this public address has not been tested yet.

SHA-256:

```
b1540fe53d65f114c9865ad838e46eb6812e494a2ebbcc261ad81d76274b2615  index.html
4c91b8d155094ccdfc5c9b4c82b70e64f15514ddc1b4abf383a13bc92239b4dd  screen.css
58d2782bdc1880c7a04177c9a47041c1f1066bf8c508e1594963561b8501062f  playout.js
64b437f41674129c3df5f6a4d5274adfbac3ee156a54ddfc614ae1496ffd17e2  receiver.js
```
