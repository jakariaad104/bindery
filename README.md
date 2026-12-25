# Bindery

A free PDF editor and toolkit with 42 tools that runs entirely in the browser. There is no server, no sign-up and no limits, and files are never uploaded.

**[Open the live site](https://jakariaad104.github.io/bindery/)**

![Changing the heading of a PDF in place](docs/screenshots/edit.png)

## What it can do

**Edit what's already in a PDF.** Click any text and retype it. The original font, size, color and spacing are kept, paragraphs rewrap, and the old words are really gone from the file. Existing images and links can be moved, replaced or deleted too, and find and replace covers the whole document.

| Arrange pages | Edit and sign | Convert | Protect and manage |
|---|---|---|---|
| Merge PDFs and images | Edit text, images and links | Word and web pages to PDF | Compress |
| Split by pages, size, bookmarks or text | Comments, highlights, shapes | Images and text to PDF | Add or remove a password (AES-256) |
| Organize, extract, delete, rotate | Sign: draw, type or photograph | PDF to Word, Excel, PowerPoint | Redact permanently |
| Crop, resize, flip, cut in half | Create and fill in forms | PDF to images and text | Flatten forms, grayscale |
| Several pages per sheet | Watermark, page numbers, Bates numbers | Extract images | Edit or remove document details |
| Mix fronts and backs of a scan | Edit bookmarks, remove markup | Make scans searchable in 10 languages, straighten them | Repair, rename by content, process many files |

It works offline after the first visit, and browsers can install it as an app.

![The Bindery home page, listing its tools](docs/screenshots/home.png)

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
    content/   Reads and rewrites a page's drawing instructions, for editing existing text
  tools/       One component per tool, listed in registry.ts
  components/  Shared interface: workbench, page thumbnails, form fields
  state/       Open files, downloads and hooks
tests/
  unit/        Engine tests that run in Node
  e2e/         Tests that use each tool in a real browser and read the saved file
```

[pdf-lib](https://github.com/cantoo-scribe/pdf-lib) writes PDFs, [pdf.js](https://mozilla.github.io/pdf.js/) displays them, and [Tesseract.js](https://tesseract.projectnaptha.com/) recognizes text.

### Decisions worth knowing about

- **Editing text rewrites the page.** A PDF has no paragraphs, only instructions such as "show these glyphs here". `engine/content/` parses them, follows the graphics state to find where every glyph lands, and groups glyphs into lines. An edit replaces the affected instructions in place. Unchanged letters keep their exact glyphs and spacing, new ones reuse the original font where it has them, and a similar open font fills in the rest. A word-by-word comparison keeps formatting such as bold on the words that didn't change.
- **Privacy is enforced, not just promised.** The built page has a Content Security Policy that only lets it connect to its own address. The browser tests also fail if any request goes elsewhere, and the OCR engine is served with the site instead of from a CDN.
- **Redaction rebuilds the page.** A black box drawn over text leaves that text in the file. Bindery turns each page into an image with the boxes burned in, so there is nothing underneath to recover. The cost is that the text can no longer be selected.
- **Pages are edited as the reader sees them.** PDF pages can be rotated and can start anywhere, so "top right" isn't a fixed place. `engine/geometry.ts` converts between what is displayed and what is stored.
- **Any language can be added.** The standard PDF fonts only cover Western European letters. Bindery embeds open fonts for Latin, Greek, Cyrillic and Bengali, and draws any other script with the browser and places it as an image.
- **Previews are real.** Watermark, crop and page number previews run the actual operation on the page being shown.

## Limits

- Text in scans is part of a picture, so it can be covered but not retyped.
- Existing text can be changed in scripts the bundled fonts cover: Latin, Greek, Cyrillic and Bengali.
- Converting to and from Word keeps text, headings and lists, but not the exact layout. PDF to Excel depends on clear gaps between columns.
- Form fields accept Western European letters only.
- Signatures are pictures, not certificate-based digital signatures.
- Old `.doc` files and live web addresses can't be converted, since that needs a server.
- Very large files are limited by the browser's memory.

## Publishing

Every push to `main` is linted, tested and built, then published to GitHub Pages if everything passes. In a fork, first open **Settings > Pages** and set the source to **GitHub Actions**.

## License

[MIT](LICENSE). The bundled fonts use the SIL Open Font License. Built with the help of Claude, an AI assistant by Anthropic.
