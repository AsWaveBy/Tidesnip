# Third-party notices

Tidesnip's original code is available under the MIT License, copyright (c) 2026 ASWAVEBY LLC.
See `LICENSE` in the source tree or `LICENSE.txt` in the web build.
The license grants no trademark rights in the Tidesnip or Aswaveby names or logos.
Third-party components retain their own licenses and notices.

The source tree records package versions in `package-lock.json`. Run `npm ci` to
install the packages under `node_modules/`. The web paths below are relative to
the root of the built site (`dist/`). Keep these notices and the accompanying
license files with any copies of the web build.

## Browser code

| Component and purpose | Copyright and license | Installed file under `node_modules/` | Web path |
| --- | --- | --- | --- |
| [PDF.js](https://github.com/mozilla/pdf.js) 6.5.438, PDF reader and worker | Copyright 2024 Mozilla Foundation. Apache License 2.0 | `pdfjs-dist/LICENSE` | `pdfjs/LICENSE` |
| [fflate](https://github.com/101arrowz/fflate) 0.8.4, ZIP export | Copyright (c) 2026 Arjun Barrett. MIT | `fflate/LICENSE` | `licenses/fflate.txt` |
| [Vite](https://github.com/vitejs/vite) 8.4.3, module preload helpers | Copyright (c) 2019-present, VoidZero Inc. and Vite contributors. MIT | `vite/LICENSE.md` | `licenses/vite.md` |

The build bundles and minifies the PDF.js reader with Tidesnip's code and
copies the prebuilt worker from `pdfjs-dist/build/pdf.worker.min.mjs`.
Vite's license file also includes notices for its bundled dependencies.

## PDF.js resources

The build copies the resources in this table and their licenses unchanged from
`node_modules/pdfjs-dist/` to `pdfjs/`. For each web path below, replace
`pdfjs/` with `node_modules/pdfjs-dist/` to read the installed copy.

| Resource | Attribution and terms | Web path to full terms |
| --- | --- | --- |
| Adobe character maps (CMaps) | Copyright 1990-2009 Adobe Systems Incorporated. All rights reserved. BSD 3-Clause | `pdfjs/cmaps/LICENSE` |
| Foxit Type 1 fonts | Copyright 2014 PDFium Authors. All rights reserved. BSD 3-Clause | `pdfjs/standard_fonts/LICENSE_FOXIT` |
| `CGATS001Compat-v2-micro.icc` color profile | CC0 1.0 Universal | `pdfjs/iccs/LICENSE` |

### Liberation Sans 1.07.4

Copyright © 2007-2011 Red Hat, Inc. All rights reserved. LIBERATION is a
trademark of Red Hat, Inc. The fonts are distributed under GNU GPL v2 with
the exceptions and additional terms in the Liberation agreement.

Tidesnip skips the patched TrueType files in `pdfjs-dist`. It ships the
unmodified Regular, Bold, Italic and Bold Italic faces from the
[upstream binary release](https://dev-www.libreoffice.org/src/134d8262145fc793c6af494dcace3e71-liberation-fonts-ttf-1.07.4.tar.gz)
and the [matching upstream source archive](https://deb.debian.org/debian/pool/main/f/fonts-liberation/fonts-liberation_1.07.4.orig.tar.gz).
The build verifies both downloads against SHA-256 values in `build/fonts.ts`.

The web build provides the following files free of charge at the same site.

| File | Web path |
| --- | --- |
| Complete corresponding source, including the editable SFD files, Makefile and FontForge scripts | `licenses/fonts-liberation_1.07.4.orig.tar.gz` |
| Liberation agreement and GNU GPL v2, from `License.txt` and `COPYING` | `pdfjs/standard_fonts/LICENSE_LIBERATION` |
| SHA-256 checksums for all four fonts, the license and the source archive, with paths relative to the site root | `licenses/fonts.sha256` |

When redistributing the web build, keep the corresponding source and license
available with the fonts as required by the agreement and GNU GPL v2 section 3.

### WebAssembly and supporting JavaScript

The `pdfjs/wasm/` directory includes the WebAssembly modules, JavaScript
fallbacks for JBIG2 and OpenJPEG, and the QuickJS evaluation script.
Each row lists the upstream component and its PDF.js integration.

| Component | Upstream notice and terms | PDF.js integration notice and terms |
| --- | --- | --- |
| JBIG2 | Copyright 2014 The PDFium Authors. BSD 3-Clause and Apache 2.0 texts in `pdfjs/wasm/LICENSE_JBIG2` | Copyright 2026 Mozilla Foundation. Apache 2.0 notice in `pdfjs/wasm/LICENSE_PDFJS_JBIG2`, full license in `pdfjs/LICENSE` |
| OpenJPEG | Universite catholique de Louvain (UCL), Benoit Macq and other contributors. Individual copyright notices and BSD 2-Clause terms in `pdfjs/wasm/LICENSE_OPENJPEG` | Copyright (c) 2024, Mozilla Foundation. BSD 2-Clause in `pdfjs/wasm/LICENSE_PDFJS_OPENJPEG` |
| qcms | Copyright (C) 2009-2024 Mozilla Corporation and (C) 1998-2007 Marti Maria. MIT in `pdfjs/wasm/LICENSE_QCMS` | MIT in `pdfjs/wasm/LICENSE_PDFJS_QCMS` |
| QuickJS | Copyright (c) 2017-2021 Fabrice Bellard and Charlie Gordon. MIT in `pdfjs/wasm/LICENSE_QUICKJS` | Copyright (c) 2026 Mozilla Foundation. MIT in `pdfjs/wasm/LICENSE_PDFJS_QUICKJS` |
