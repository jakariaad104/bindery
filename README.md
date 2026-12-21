# Bindery

A PDF toolkit with 26 tools that runs entirely in the browser. Files are never uploaded: there is no server.

![The Bindery home page, listing its tools](docs/screenshots/home.png)

## Tools

| Arrange pages | Edit and sign | Convert | Protect and shrink |
|---|---|---|---|
| Merge | Edit: text, shapes, highlights, images | Images to PDF | Compress |
| Split | Sign: draw, type or upload | PDF to JPG or PNG | Add password (AES-256) |
| Organize: reorder, copy, turn, insert | Fill in forms | PDF to Word | Remove password |
| Extract, delete and rotate pages | Watermark | PDF to text | Redact permanently |
| Crop | Page numbers, headers, footers | Text to PDF | Flatten forms |
| 2, 4, 6 or 9 pages per sheet | | Make scans searchable (OCR) | Edit or remove document details, grayscale |

The result of one tool can go straight into the next.

![Editing a PDF with a highlight, an oval and a note](docs/screenshots/edit.png)

## Run it

You need Node.js 22 or newer.

```bash
npm install
npm run dev
```

| Command | What it does |
|---|---|
| `npm run build` | Type-checks and builds the site into `dist/` |
| `npm run preview` | Serves the built site |
| `npm test` | Unit tests |
| `npm run test:e2e` | Browser tests against the built site. Run `npm run build` and `npx playwright install chromium` first |
| `npm run lint` | Lints the code |

## How it works

```
src/
  engine/      PDF operations. No React: bytes in, bytes out
  tools/       One component per tool, listed in registry.ts
  components/  Shared interface: workbench, page thumbnails, form fields
  state/       Open files, downloads and hooks
tests/
  unit/        Engine tests that run in Node
  e2e/         Tests that use each tool in a real browser and read the saved file
```

[pdf-lib](https://github.com/cantoo-scribe/pdf-lib) writes PDFs, [pdf.js](https://mozilla.github.io/pdf.js/) displays them, and [Tesseract.js](https://tesseract.projectnaptha.com/) recognizes text.

### Decisions worth knowing about

- **Privacy is enforced, not just promised.** The built page has a Content Security Policy that only lets it connect to its own address. The browser tests also fail if any request goes elsewhere, and the OCR engine is served with the site instead of from a CDN.
- **Redaction rebuilds the page.** A black box drawn over text leaves that text in the file. Bindery turns each page into an image with the boxes burned in, so there is nothing underneath to recover. The cost is that the text can no longer be selected.
- **Pages are edited as the reader sees them.** PDF pages can be rotated and can start anywhere, so "top right" isn't a fixed place. `engine/geometry.ts` converts between what is displayed and what is stored.
- **Any language can be added.** The standard PDF fonts only cover Western European letters. Other scripts are drawn by the browser and placed as an image.
- **Previews are real.** Watermark, crop and page number previews run the actual operation on the page being shown.

## Limits

- PDF to Word keeps text and headings, not images, columns or tables.
- Text recognition is for printed English.
- Form fields accept Western European letters only.
- Merging and splitting don't keep bookmarks, and fields in merged forms may stop being fillable.
- Signatures are pictures, not certificate-based digital signatures.
- Existing text in a PDF can be covered or added to, but not retyped.
- Very large files are limited by the browser's memory.

## Publish on GitHub Pages

1. In the repository, open **Settings > Pages** and set the source to **GitHub Actions**.
2. Under **Settings > Secrets and variables > Actions > Variables**, add `DEPLOY_PAGES` with the value `true`.
3. Push to `main`, or rerun the latest CI workflow.

## License

[MIT](LICENSE). Built with the help of Claude, an AI assistant by Anthropic.
