# Perfumery-planner for Nintendo 3DS
Fragrance formula maker intended for DIY perfumers. This branch is the 3DS homebrew app; the website lives on `main`.

## Install
You need a 3DS that can already run homebrew.
1. Copy `FragranceMaker.3dsx` to the `3ds` folder on the SD card.
2. Open the Homebrew Launcher & choose Fragrance Maker.

## Move formulas between the website & the 3DS
- **Website to 3DS:** in My Notebook choose Export All, copy the file to `3ds/FragranceMaker/` on the SD card, then press B (Import) in the app.
- **3DS to website:** in My Notebook choose Import Formulas & pick `3ds/FragranceMaker/formulas.json` from the SD card. Importing always adds copies, so tick only the ones you want.

The app saves by itself about a second after each change.

## Build
GitHub builds it on every push to this branch (Actions tab, "Build 3DS app"). To build it yourself with Docker:

    docker run --rm -v "$PWD":/w -w /w devkitpro/devkitarm make
