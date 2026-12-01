# Projects Map

Reorganized on 2026-07-24. Projects are grouped by theme into the folders below.

## Travel-Checkin
Flight/travel check-in apps and prototypes.
- Checkin
- abgTravel
- checkintravel
- checkintravel-master
- checkintravel2
- checkintravel_heroku
- cit-test
- places
- servertest

## RealEstate
- realtyexplorers
- usRealEstate

## ShiftManager
- shift-manager
- shift-manager_1.0

## Media-Photo-Video
Photo/video sync, backup, and streaming tools.
- http-video-stream
- my-youtube-dl
- nodeCam
- phonePicturesBackup
- photoVidSync
- picturesClassifier
- youtubeDL

## Angular-Learning
Angular CLI tutorial/scaffold projects.
- angular-tour-of-heros
- material-ng
- my-ng-app
- my-test-scss
- temp

## Node-Express-Learning
Node/Express/Mongo learning projects.
- Passport Authentication
- SynMgr
- learnexpress
- meanauthapp
- mongo-proj
- node-mdb-reader
- node-mongoose-test

## Algorithms-Practice
Coding practice, algorithms, and small games.
- PyDev
- benyaminC#
- benyaminPy
- leetCode
- wordel

## AI-Claude
- AI
- claudeCodeProjects

## Misc-Small-Apps
- app1
- app2
- my-app

## Synagogue
- heichalMgr
- sinagogueTimes

## Archive-OldOrEmpty
Old, empty, or one-off files/projects.
- ConsoleApp1.sln
- LockScreenApps.zip
- final-project-bookmeup
- java
- mce
- startbootstrap-landing-page-gh-pages.zip
- template-industrius
- visual_studio_2015
- win-network-identification
- win-network-identification.7z
- משימת קוד C#.docx

---

## Manual cleanup needed

The sandbox tool used to reorganize this folder could not delete files on this drive (permission restriction on this mount). Everything was copied and verified (byte-for-byte, via `diff`) into its new location, but the **original copies** below are still sitting at the root of `E:\Projects` and should be deleted manually via File Explorer once you've confirmed the new locations look right:

- `E:\Projects\checkintravel_heroku` → now at `Travel-Checkin\checkintravel_heroku`
- `E:\Projects\learnexpress` → now at `Node-Express-Learning\learnexpress`
- `E:\Projects\nodeCam` → now at `Media-Photo-Video\nodeCam`
- `E:\Projects\shift-manager` → now at `ShiftManager\shift-manager` (note: the `.next` build cache folder inside `shift-manager\$$frontend` was intentionally not copied — it's disposable build output, not source)
- `E:\Projects\Archive-OldOrEmpty\_test` and `E:\Projects\testdirB` — empty leftover test folders, safe to delete

All other projects were moved (not copied) directly, so there are no duplicates for those.
