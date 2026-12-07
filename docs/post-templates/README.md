# AnchorCCTP Social Post Design Templates

Template studio & vector-ready generator untuk membuat visual postingan AnchorCCTP dengan identitas visual yang sama persis dengan website (`apps/demo`).

## Isi Folder
- `studio.html` — Generator interaktif (`1200 × 675` / export `2400 × 1350` PNG + **Export SVG** agar bisa langsung di-edit ulang di Figma / Illustrator).
- Asset logo & ikon resmi di repo:
  - Logo utama: `apps/demo/public/assets/img/final.svg`
  - Logo source chain: `apps/demo/public/logos/` (`ethereum.svg`, `arbitrum.svg`, `base.svg`, `solana.svg`, `polygon.svg`, `avalanche.svg`, `usdc.svg`)

## Design System (Brand Tokens)
| Token | Hex / Value | Pemakaian |
| :--- | :--- | :--- |
| Canvas | `#070C18` | Background utama seluruh slide |
| Surface | `#0B132B` | Panel kode / input-output container |
| Primary Accent | `#3E6BFF` | Satu aksen utama (heading highlight, dot, garis kiri `border-l-2`, tag) |
| Border | `rgba(255, 255, 255, 0.1)` | Divider tipis 1px |
| Text Primary | `#F8FAFC` / `#FFFFFF` | Judul & teks utama |
| Text Muted | `#94A3B8` / `#64748B` | Deskripsi & metadata footer |
| Display / Body Font | `Plus Jakarta Sans` | Judul editorial & body copy |
| Mono Font | `JetBrains Mono` | Tag uppercase, nomor baris, & snippet kode |

## Cara Pakai (Untuk Tim Konten / Desain)
1. Buka `docs/post-templates/studio.html` langsung di browser (Chrome / Edge / Safari).
2. Pilih salah satu dari **4 Layout Template**:
   - **Release (3 Slides):** Cover versi besar, daftar 4 fitur (`02/03`), dan snippet instalasi (`03/03`).
   - **Workflow (`WorkflowSection`):** Split asimetris kiri-kanan dengan watermark `01–04` & timeline biru `#3E6BFF` (tanpa kotak card).
   - **Code + Callouts:** Panel kode monospace di kiri + 3 penjelasan singkat di kanan.
   - **I/O Contract:** Perbandingan 2 kolom (`Input` -> `Output`).
3. Edit teks/tag sesuai materi postingan baru.
4. Klik **Download PNG (2400×1350)** untuk langsung upload, atau **Download SVG (Figma)** jika ingin diolah ulang sebagai layer vector di Figma/Illustrator.
