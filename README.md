# Tidesnip

English · [简体中文](./README.zh-CN.md)

**Paste clips from several PDFs into your notes as one image. Each clip comes with a source label and page number.**

[Open the free public beta](https://tidesnip.aswaveby.com/) in desktop Edge or Chrome. No account or installation is required. The interface is in Simplified Chinese. Both browsers have been tested on Windows. macOS has not been verified.

Your PDFs, clips and backups stay on your device. The browser requests static files from this site to load the app, prepare offline access and check for updates. The hosting provider can see these visits.

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="./assets/workspace.png">
  <img src="./assets/demo.gif" width="1060" alt="Tidesnip opens sample PDF A, clips the tidal range formula on page 2, switches to sample PDF B to clip the high and low tide readings on page 1, checks both cards in order and copies them as one combined image.">
</picture>

## Two PDFs, one paste

What was the tidal range? We made two sample handouts for this example, one with the formula and one with the measurements. You can follow along with your own PDFs.

1. **Clip the formula.** Click **用示例 PDF 试试** (Try the sample PDFs) to open handout A, go to page 2, press `S` and drag a box around the formula. Release to add a card to the sidebar.
2. **Switch PDFs.** Click **换另一份示例** (Switch sample) to open handout B and drag around the high and low tide readings on page 1. The first card stays in the sidebar. Keep clipping or press `Esc` to stop.
3. **Choose the order.** Check A, then B. Click **复制长图** (Copy image) and press `Ctrl+V` once in a note that accepts images.

Now you can work out the tidal range from a single image. Subtract low tide from high tide to get **4.8 m − 1.2 m = 3.6 m**. Each label shows the source letter and PDF page number, which may differ from the printed page number.

![One PNG with the tidal range formula from A, page 2, above the measurements from B, page 1](./assets/result.png)

To see the context, click a card’s thumbnail or source. Allow file access if prompted. If the PDF has moved, drop the original back in to jump to the highlighted passage.

## Move your library to the beta

The beta and `http://localhost:4173/` have separate libraries, even on the same computer. Each browser profile has its own copy.

1. In the original browser profile, save any pending clips in other tabs. Download unsaved images from older versions before closing them. If you don't see **备份与恢复** (Backup and restore), update the local app using the instructions below and reopen the original address.
2. In **备份与恢复**, choose **备份摘录库** (Back up library). Keep the downloaded `.tidesnip` file private. It contains filenames, document fingerprints, clip images and their positions. It is unencrypted and excludes the original PDFs and file permissions.
3. Open the [beta](https://tidesnip.aswaveby.com/) with an empty library. Before clipping anything, choose **备份与恢复 → 恢复摘录库** (Restore library) and select the backup. Restore only works in an empty library. Keep your original library and backup while you check the images, order and page numbers.
4. To jump back to the source, select or drop the matching PDF the first time you open a clip from each document. You can view and export the clips without the PDF.

## Work offline

On the beta, open **离线使用** (Offline access) and stay connected until you see **离线资源已就绪**. You can then reopen the same address offline, clip new local PDFs, export and back up your library. If your browser offers installation, it is optional. When **新版就绪** appears, save your work and close other Tidesnip tabs before choosing **刷新到新版本**. Reopen the PDF after refreshing.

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
- **Export.** Choose **导出所选** for selected clips in the order you checked them, or **导出本书** for all clips from the open PDF in page order. Unzip the archive and open `Tidesnip.md` in a Markdown viewer, keeping `images/` alongside it. The ZIP includes original filenames and cannot restore the library. Review it before sharing.

## Troubleshooting

| Problem | What to try |
| --- | --- |
| Library looks empty | Return to the same browser profile and exact address above. Private windows, `127.0.0.1` and other ports use separate storage. |
| A card says **未保存** (Unsaved) | Keep the tab open and click **下载原图** to save the image. Check free space and site storage permissions, then click **重试** to retry. |
| Copy fails or the image is too large | If clipboard access fails, click **下载 PNG**. If the image exceeds the size limit, copy smaller batches or export a ZIP. |
| Port 4173 is busy | Check for a running copy of Tidesnip. Stop it in its terminal before restarting. |

## Feedback and license

To send feedback, email [hello@aswaveby.com](mailto:hello@aswaveby.com) with your browser version and steps to reproduce. Leave out documents, clips, backups, filenames and personal information.

Tidesnip’s source code is available under the [MIT License](./LICENSE). No trademark rights are granted. See [third-party notices](./THIRD_PARTY_NOTICES.md) for bundled components.
