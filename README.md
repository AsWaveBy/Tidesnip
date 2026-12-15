# Tidesnip

English · [简体中文](./README.zh-CN.md)

**Paste clips from several PDFs into your notes as one image. Each clip comes with a source label and page number.**

Tidesnip runs locally in Edge or Chrome on Windows. The interface is in Simplified Chinese. No account is required, and Tidesnip never uploads your PDFs or clips.

![Tidesnip showing two selected clips in the sidebar and the tide observations in the reader](./assets/workspace.png)

## Two PDFs, one paste

What was the tidal range? We made two sample handouts for this example, one with the formula and one with the measurements. You can follow along with your own PDFs.

1. **Clip the formula.** Drop PDF A into the reader, go to page 2, press `S` and drag a box around the formula. Release to add a card to the sidebar.
2. **Switch PDFs.** Drop in PDF B and drag around the high and low tide readings on page 1. The first card stays in the sidebar. Keep clipping or press `Esc` to stop.
3. **Choose the order.** Check A, then B. Click **复制长图** (Copy image) and press `Ctrl+V` once in a note that accepts images.

Now you can work out the tidal range from a single image. Subtract low tide from high tide to get **4.8 m − 1.2 m = 3.6 m**. Each label shows the source letter and PDF page number, which may differ from the printed page number.

![One PNG with the tidal range formula from A, page 2, above the measurements from B, page 1](./assets/result.png)

To see the context, click a card’s thumbnail or source. Allow file access if prompted. If the PDF has moved, drop the original back in to jump to the highlighted passage.

## Run locally

Use desktop Edge or Chrome on Windows, with Node.js 24 and npm installed. Download and extract the source or clone the repository. Open PowerShell in the folder containing `package.json` and run these commands in order. The first install needs internet access.

```powershell
npm ci
npm run check
npm run build
npm start
```

Open [http://localhost:4173/](http://localhost:4173/) and keep PowerShell running. Press `Ctrl+C` to stop. Next time, run just `npm start` if the code hasn’t changed. For PPT or PPTX slides, export a PDF from PowerPoint first.

## Keep your clips

- **Storage.** Your browser saves clips and source details locally in IndexedDB. Keep the original PDFs for jumping back. You can still preview and export saved clips without them. Clearing site data erases the library.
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

Report problems in [GitHub Issues](https://github.com/AsWaveBy/Tidesnip/issues) with your browser version and steps to reproduce. Leave out textbooks, PDFs, clips, ZIPs, filenames and personal information.

Tidesnip’s source code is available under the [MIT License](./LICENSE). No trademark rights are granted. See [third-party notices](./THIRD_PARTY_NOTICES.md) for bundled components.
