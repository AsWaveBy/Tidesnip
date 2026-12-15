# Tidesnip

English · [简体中文](./README.zh-CN.md)

**Paste clips from several PDFs into your notes as one image. Each clip comes with a source label and page number.**

[Open the free public beta](https://tidesnip.aswaveby.com/) in desktop Edge or Chrome. No account or installation is required. The interface is available in English and Simplified Chinese (switch at the bottom of the sidebar). Tested in desktop Edge and Chrome on Windows; macOS not yet tested.

Your PDFs, clips and backups stay on your device. The browser requests static files from this site to load the app, prepare offline access and check for updates. The hosting provider can see these visits.

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="./assets/workspace-en.png">
  <img src="./assets/demo-en.gif" width="1060" alt="Tidesnip English interface opening sample PDF A, snipping the tidal range formula on page 2, switching to sample PDF B to snip the high and low tide readings on page 1, checking both cards in order, and copying them as one combined image.">
</picture>

## Two PDFs, one paste

What was the tidal range? We made two sample handouts for this example, one with the formula and one with the measurements. You can follow along with your own PDFs.

1. **Clip the formula.** Click **Try a sample PDF** to open handout A, go to page 2, press `S` and drag a box around the formula. Release to add a card to the sidebar.
2. **Switch PDFs.** Click **Switch sample** to open handout B and drag around the high and low tide readings on page 1. The first card stays in the sidebar. Keep clipping or press `Esc` to stop.
3. **Choose the order.** Check A, then B. Click **Copy long image** and press `Ctrl+V` once in a note that accepts images.

Now you can work out the tidal range from a single image. Subtract low tide from high tide to get **4.8 m − 1.2 m = 3.6 m**. Each label shows the source letter and PDF page number, which may differ from the printed page number.

![One PNG in the English interface showing A · PDF p. 2 above the tidal range formula and B · PDF p. 1 above the measurements from North Cove](./assets/result-en.png)

To see the context, click a card’s thumbnail or source. Allow file access if prompted. If the PDF has moved, drop the original back in to jump to the highlighted passage.

## Move your library to the beta

The beta and `http://localhost:4173/` have separate libraries, even on the same computer. Each browser profile has its own copy.

1. In the original browser profile, save any pending clips in other tabs. Download unsaved images from older versions before closing them. If you don't see **Backup and restore**, update the local app using the instructions below and reopen the original address.
2. In **Backup and restore**, choose **Back up library**. Keep the downloaded `.tidesnip` file private. It contains filenames, document fingerprints, clip images and their positions. It is unencrypted and excludes the original PDFs and file permissions.
3. Open the [beta](https://tidesnip.aswaveby.com/) with an empty library. Before clipping anything, choose **Backup and restore → Restore library** and select the backup. Restore only works in an empty library. Keep your original library and backup while you check the images, order and page numbers.
4. To jump back to the source, select or drop the matching PDF the first time you open a clip from each document. You can view and export the clips without the PDF.

## Work offline

On the beta, open **Offline use** and stay connected until you see **Offline files are ready**. You can then reopen the same address offline, clip new local PDFs, export and back up your library. If your browser offers installation, it is optional. When **Update ready** appears, save your work and close other Tidesnip tabs before choosing **Refresh to new version**. Reopen the PDF after refreshing.

## Run locally

Use desktop Edge or Chrome on Windows, with Node.js 24 and npm installed. Download and extract the source or clone the repository. Open PowerShell in the folder containing `package.json` and run these commands in order. The first install and build need internet access for dependencies and the [original fonts and corresponding source](./THIRD_PARTY_NOTICES.md#liberation-sans-1074).

```powershell
npm ci
npm run check
npm run build
npm start
```

Open [http://localhost:4173/](http://localhost:4173/) and keep PowerShell running. Press `Ctrl+C` to stop. Next time, run just `npm start` if the code hasn’t changed. For PPT or PPTX slides, export a PDF from PowerPoint first.

## Keep your clips

- **Storage.** Your browser saves clips and source details locally in IndexedDB. Clearing site data erases the library and offline files. The browser may also reclaim storage. Back up important clips regularly.
- **Undo.** `Delete` removes selected cards without confirmation. Press `Ctrl+Z` to undo captures and deletions, most recent first, before you refresh or close the tab.
- **Export.** Choose **Export selected** for selected clips in the order you checked them, or **Export PDF** for all clips from the open PDF in page order. Unzip the archive and open `Tidesnip.md` in a Markdown viewer, keeping `images/` alongside it. The ZIP includes original filenames and cannot restore the library. Review it before sharing.

## Troubleshooting

| Problem | What to try |
| --- | --- |
| Library looks empty | Return to the same browser profile and exact address above. Private windows, `127.0.0.1` and other ports use separate storage. |
| A card says **Not saved** | Keep the tab open and click **Download image** to save the image. Check free space and site storage permissions, then click **Retry**. |
| Copy fails or the image is too large | If clipboard access fails, click **Download PNG**. If the image exceeds the size limit, copy smaller batches or export a ZIP. |
| Port 4173 is busy | Check for a running copy of Tidesnip. Stop it in its terminal before restarting. |

## Feedback and license

To send feedback, email [hello@aswaveby.com](mailto:hello@aswaveby.com) with your browser version and steps to reproduce. Leave out documents, clips, backups, filenames and personal information.

Tidesnip’s source code is available under the [MIT License](./LICENSE). No trademark rights are granted. See [third-party notices](./THIRD_PARTY_NOTICES.md) for bundled components.
