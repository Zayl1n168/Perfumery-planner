# Perfumery-planner for Nintendo 3DS
Fragrance formula maker intended for DIY perfumers. This branch is the 3DS homebrew app; the website lives on `main`.

## Install
You need a 3DS that can already run homebrew.
1. Copy `FragranceMaker.3dsx` to the `3ds` folder on the SD card.
2. Open the Homebrew Launcher & choose Fragrance Maker.

## Sign in
1. In the app press B (Menu) & choose Sign in with Google.
2. On your phone or computer go to google.com/device & enter the code from the top screen. Use the same Google account as on the website.

Your perfumes & accords then sync with the website. Changes are sent when you leave a formula, delete one, or quit. Without internet you can keep working: changes are saved on the SD card & sent later. If a formula was changed in two places, the 3DS version is kept as a separate "(3DS copy)".

The SD card holds your sign-in (`3ds/FragranceMaker/session.json`), so choose Sign out in the menu before lending the 3DS or the card to anyone.

Not in the app yet: batches, stockroom, wishlist, dashboard, Discovery, formulas shared with you, notes log & version history.

## Without signing in
- **Website to 3DS:** in My Notebook choose Export All, copy the file to `3ds/FragranceMaker/` on the SD card, then choose Import a website export in the app's menu.
- **3DS to website:** in My Notebook choose Import Formulas & pick `3ds/FragranceMaker/formulas.json` from the SD card. Importing always adds copies, so tick only the ones you want.

## Build
GitHub builds it on every push to this branch (Actions tab, "Build 3DS app"). To build it yourself with Docker:

    docker run --rm -v "$PWD":/w -w /w devkitpro/devkitarm make

Sign-in needs the Google client secret (OAuth client type "TVs and Limited Input devices"). Never commit it. Add it on GitHub under Settings > Secrets and variables > Actions as `GOOGLE_CLIENT_SECRET`, or pass it to Docker with `-e GOOGLE_CLIENT_SECRET`. It ends up inside the built `.3dsx`, so only share the app with people you trust with it.

| File | What it does |
| --- | --- |
| `source/main.cpp` | Screens & buttons |
| `source/book.cpp` | Formulas on the SD card |
| `source/cloud.cpp` | Google sign-in & syncing with Firestore |
| `source/config.h` | Which Firebase project to use |
| `romfs/google-roots.pem` | Certificates that prove a server really is Google's |
