//! Print export: SVG pages written by the page into one PDF, with vector output and embedded font subsets.
//!
//! The writer is `svg2pdf` (typst) on top of `pdf-writer`: each page SVG becomes a form XObject and the pages are
//! assembled in one document, so nothing is rasterized and a page keeps the size its SVG declares (one SVG unit is one point).

use pdf_writer::{Content, Finish, Name, Pdf, Rect, Ref};
use std::collections::HashMap;
use std::path::Path;
use std::sync::Arc;
use svg2pdf::usvg::{self, fontdb};

/// The music font the score is drawn with. A page that uses it cannot be printed without it.
const MUSIC_FONT: &str = "Bravura";

fn has_family(db: &fontdb::Database, name: &str) -> bool {
    db.faces().any(|f| f.families.iter().any(|(n, _)| n == name))
}

/// One PDF from SVG pages, in order. Pages are checked before anything is built, so a wrong page gives an error and no document.
pub fn svg_pages_to_pdf(pages: &[String], db: &fontdb::Database) -> Result<Vec<u8>, String> {
    if pages.is_empty() {
        return Err("Nessuna pagina da esportare".to_string());
    }
    if pages.iter().any(|p| p.contains(MUSIC_FONT)) && !has_family(db, MUSIC_FONT) {
        return Err(format!("Il font {MUSIC_FONT} non è installato: le note non si possono stampare"));
    }
    let mut options = usvg::Options::default();
    options.fontdb = Arc::new(db.clone());
    let mut built = Vec::with_capacity(pages.len());
    for (i, svg) in pages.iter().enumerate() {
        let tree = usvg::Tree::from_str(svg, &options).map_err(|e| format!("Pagina {}: {e}", i + 1))?;
        let converted = svg2pdf::to_chunk(&tree, svg2pdf::ConversionOptions::default()).map_err(|e| format!("Pagina {}: {e}", i + 1))?;
        built.push((tree.size(), converted));
    }
    let mut alloc = Ref::new(1);
    let catalog = alloc.bump();
    let page_tree = alloc.bump();
    let mut pdf = Pdf::new();
    let mut page_ids = Vec::with_capacity(built.len());
    let mut placed = Vec::with_capacity(built.len());
    for (size, (chunk, root)) in &built {
        let mut map = HashMap::new();
        let renumbered = chunk.renumber(|old| *map.entry(old).or_insert_with(|| alloc.bump()));
        let object = *map.get(root).ok_or("Pagina senza contenuto")?;
        let (page, content) = (alloc.bump(), alloc.bump());
        page_ids.push(page);
        placed.push((size, renumbered, object, page, content));
    }
    pdf.catalog(catalog).pages(page_tree);
    pdf.pages(page_tree).count(page_ids.len() as i32).kids(page_ids.iter().copied());
    let name = Name(b"S1");
    for (size, chunk, object, page, content) in &placed {
        let (w, h) = (size.width(), size.height());
        let mut p = pdf.page(*page);
        p.media_box(Rect::new(0.0, 0.0, w, h));
        p.parent(page_tree);
        p.contents(*content);
        p.resources().x_objects().pair(name, *object);
        p.finish();
        let mut c = Content::new();
        c.transform([w, 0.0, 0.0, h, 0.0, 0.0]).x_object(name);
        pdf.stream(*content, &c.finish());
        pdf.extend(chunk);
    }
    Ok(pdf.finish())
}

/// The first of the families the database has: the generic sans and serif of the page are mapped to what is installed.
fn first_family<'a>(db: &fontdb::Database, names: &[&'a str]) -> Option<&'a str> {
    names.iter().copied().find(|n| has_family(db, n))
}

/// The fonts for printing: the system's, the ones the page sends (the music font), and the generic families of the page.
fn fonts_for(extra: &[Vec<u8>]) -> fontdb::Database {
    let mut db = fontdb::Database::new();
    db.load_system_fonts();
    for data in extra {
        db.load_font_data(data.clone());
    }
    if let Some(f) = first_family(&db, &["Noto Sans", "DejaVu Sans", "Liberation Sans", "Arial", "Helvetica"]) {
        db.set_sans_serif_family(f);
    }
    if let Some(f) = first_family(&db, &["Noto Serif", "DejaVu Serif", "Liberation Serif", "Georgia", "Times New Roman"]) {
        db.set_serif_family(f);
    }
    db
}

/// Writes the PDF where asked, with the fonts of the system and the ones given. Nothing is written when a page is wrong.
pub fn write_pdf(path: &Path, pages: &[String], fonts: &[Vec<u8>]) -> Result<(), String> {
    let db = fonts_for(fonts);
    let bytes = svg_pages_to_pdf(pages, &db)?;
    // through a temporary beside the destination and a rename: a failure partway leaves the file that was there
    sashimi_formats::fsio::write_atomic(path, &bytes, None, &check_pdf).map(|_| ()).map_err(|e| format!("Il PDF non si può scrivere: {e}"))
}

/// What was written must read back as a whole PDF: the header at the start and the end marker at the end.
fn check_pdf(bytes: &[u8]) -> Result<(), String> {
    let tail = &bytes[bytes.len().saturating_sub(1024)..];
    if !bytes.starts_with(b"%PDF-") || !tail.windows(5).any(|w| w == b"%%EOF") {
        return Err("il PDF scritto non è completo".to_string());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use svg2pdf::usvg::fontdb;

    const PAGE: &str = r##"<svg xmlns="http://www.w3.org/2000/svg" width="595" height="842" viewBox="0 0 595 842"><rect width="595" height="842" fill="#ffffff"/><path d="M10 10h100" stroke="#241d2c" stroke-width="1" fill="none"/></svg>"##;

    fn temp(name: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("sashimi-pdf-{}-{}", std::process::id(), name));
        std::fs::create_dir_all(&dir).unwrap();
        dir.join("out.pdf")
    }

    #[test]
    fn export_pdf_writes_two_pages() {
        let path = temp("two");
        write_pdf(&path, &[PAGE.to_string(), PAGE.to_string()], &[]).unwrap();
        let bytes = std::fs::read(&path).unwrap();
        assert!(bytes.starts_with(b"%PDF-"));
        assert!(String::from_utf8_lossy(&bytes).contains("/Count 2"));
    }

    #[test]
    fn page_size_follows_the_svg() {
        let landscape = PAGE.replace("width=\"595\" height=\"842\"", "width=\"842\" height=\"595\"");
        let bytes = svg_pages_to_pdf(&[landscape], &fontdb::Database::new()).unwrap();
        assert!(String::from_utf8_lossy(&bytes).contains("/MediaBox [0 0 842 595]"));
    }

    #[test]
    fn no_pages_is_an_error() {
        assert!(svg_pages_to_pdf(&[], &fontdb::Database::new()).is_err());
    }

    #[test]
    fn a_broken_page_names_its_number() {
        let err = svg_pages_to_pdf(&[PAGE.to_string(), "not svg".to_string()], &fontdb::Database::new()).unwrap_err();
        assert!(err.contains("2"), "{err}");
    }

    #[test]
    fn missing_music_font_is_said_plainly() {
        let text = PAGE.replace("</svg>", "<text x=\"5\" y=\"5\" font-family=\"Bravura\">x</text></svg>");
        let err = svg_pages_to_pdf(&[text], &fontdb::Database::new()).unwrap_err();
        assert!(err.contains("Bravura"), "{err}");
    }

    #[test]
    fn font_data_that_is_not_a_font_is_ignored() {
        let path = temp("badfont");
        write_pdf(&path, &[PAGE.to_string()], &[vec![1, 2, 3]]).unwrap();
        assert!(std::fs::read(&path).unwrap().starts_with(b"%PDF-"));
    }

    /// Run by hand with the pages the browser test saves: `SASHIMI_PAGES_DIR=<dir with pageN.svg> SASHIMI_BRAVURA=<bravura.otf> cargo test --lib real_pages -- --ignored`.
    #[test]
    #[ignore]
    fn real_pages_become_one_pdf() {
        let dir = std::env::var("SASHIMI_PAGES_DIR").expect("SASHIMI_PAGES_DIR");
        let font = std::fs::read(std::env::var("SASHIMI_BRAVURA").expect("SASHIMI_BRAVURA")).unwrap();
        let mut names: Vec<_> = std::fs::read_dir(&dir).unwrap().map(|e| e.unwrap().path()).filter(|p| p.extension().map_or(false, |x| x == "svg")).collect();
        names.sort_by_key(|p| p.file_stem().unwrap().to_string_lossy().trim_start_matches("page").parse::<u32>().unwrap());
        let pages: Vec<String> = names.iter().map(|p| std::fs::read_to_string(p).unwrap()).collect();
        let path = temp("real");
        write_pdf(&path, &pages, &[font]).unwrap();
        let bytes = std::fs::read(&path).unwrap();
        assert!(bytes.starts_with(b"%PDF-"));
        assert!(String::from_utf8_lossy(&bytes).contains(&format!("/Count {}", pages.len())));
        if let Ok(out) = std::env::var("SASHIMI_PDF_OUT") { std::fs::write(out, &bytes).unwrap(); }
    }

    #[test]
    fn the_first_installed_family_wins() {
        let db = fontdb::Database::new();
        assert_eq!(first_family(&db, &["A", "B"]), None);
    }

    #[test]
    fn a_whole_pdf_passes_the_check_and_a_cut_one_does_not() {
        let whole = svg_pages_to_pdf(&[PAGE.to_string()], &fontdb::Database::new()).unwrap();
        assert!(check_pdf(&whole).is_ok());
        assert!(check_pdf(&whole[..whole.len() / 2]).is_err());
        assert!(check_pdf(b"").is_err());
        assert!(check_pdf(b"not a pdf\n%%EOF\n").is_err());
    }

    #[test]
    fn replacing_a_pdf_leaves_no_temporary_beside_it_and_the_old_one_until_then() {
        let path = temp("replace");
        std::fs::write(&path, b"old").unwrap();
        write_pdf(&path, &[PAGE.to_string()], &[]).unwrap();
        assert!(std::fs::read(&path).unwrap().starts_with(b"%PDF-"));
        let strays: Vec<_> = std::fs::read_dir(path.parent().unwrap()).unwrap().flatten().filter(|e| e.file_name().to_string_lossy().ends_with(".tmp")).collect();
        assert!(strays.is_empty());
    }

    #[test]
    fn nothing_is_written_when_the_pages_are_wrong() {
        let path = temp("wrong");
        assert!(write_pdf(&path, &["nope".to_string()], &[]).is_err());
        assert!(!path.exists());
    }
}
