// PDFの表示に使う文字表(cmaps)と標準の書体を、pdfjs-dist から public/pdfjs/ に写す。
// build と dev の前に自動で動く（package.json の prebuild / predev）。使っているのは lib/pdf.ts。
import { cpSync } from 'node:fs';

const root = new URL('../', import.meta.url);
for (const dir of ['cmaps', 'standard_fonts']) {
  cpSync(new URL(`node_modules/pdfjs-dist/${dir}/`, root), new URL(`public/pdfjs/${dir}/`, root), { recursive: true });
}
