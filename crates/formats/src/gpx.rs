//! Guitar Pro 6 container: LZ-style bit stream (BCFZ) around a sector file system (BCFS).

use crate::Result;
use crate::limits::Budget;

const SECTOR: usize = 0x1000;

struct Bits<'a> {
    data: &'a [u8],
    pos: usize,
}
impl Bits<'_> {
    fn bit(&mut self) -> Option<usize> {
        let b = *self.data.get(self.pos >> 3)?;
        let v = (b >> (7 - (self.pos & 7))) & 1;
        self.pos += 1;
        Some(v as usize)
    }
    fn big(&mut self, n: usize) -> Option<usize> {
        (0..n).try_fold(0, |v, _| Some(v << 1 | self.bit()?))
    }
    fn little(&mut self, n: usize) -> Option<usize> {
        (0..n).try_fold(0, |v, i| Some(v | self.bit()? << i))
    }
}

fn u32_at(d: &[u8], p: usize) -> Option<usize> {
    Some(u32::from_le_bytes(d.get(p..p.checked_add(4)?)?.try_into().ok()?) as usize)
}

fn inflate(d: &[u8], budget: &Budget) -> Result<Vec<u8>> {
    let bad = || "Il file .gpx è danneggiato.".to_owned();
    let size = u32_at(d, 4).ok_or_else(bad)?;
    if size as u64 > budget.limits.max_bytes {
        return Err("Il file .gpx supera la dimensione massima.".into());
    }
    if size as u64 > budget.limits.expansion_cap(d.len() as u64) {
        return Err("Il file .gpx dichiara un'espansione sproporzionata rispetto alla sua dimensione.".into());
    }
    let mut bits = Bits { data: d.get(8..).ok_or_else(bad)?, pos: 0 };
    let mut out: Vec<u8> = Vec::new();
    // The stream may end a few padding bits before the declared size.
    while out.len() < size {
        let Some(flag) = bits.bit() else { break };
        if flag == 1 {
            let Some((off, len)) = bits.big(4).and_then(|w| Some((bits.little(w)?, bits.little(w)?))) else { break };
            let from = out.len().checked_sub(off).ok_or_else(bad)?;
            out.extend_from_within(from..from + off.min(len));
        } else {
            let Some(n) = bits.little(2) else { break };
            for _ in 0..n {
                let Some(b) = bits.big(8) else { break };
                out.push(b as u8);
            }
        }
    }
    out.truncate(size);
    Ok(out)
}

pub fn score(bytes: &[u8], budget: &Budget) -> Result<String> {
    let bad = || "Il contenitore .gpx è danneggiato.".to_owned();
    let raw = if bytes.starts_with(b"BCFZ") { inflate(bytes, budget)? } else { bytes.to_vec() };
    let fs = raw.strip_prefix(b"BCFS").ok_or_else(bad)?;
    let mut at = SECTOR;
    while let Some(tag) = u32_at(fs, at) {
        budget.check()?;
        if tag == 2 {
            let name = fs.get(at + 4..at + 131).ok_or_else(bad)?;
            let name = name.split(|b| *b == 0).next().unwrap_or_default();
            if name == b"score.gpif" {
                let size = u32_at(fs, at + 0x8c).ok_or_else(bad)?;
                if size as u64 > budget.limits.max_bytes {
                    return Err("Il file .gpx supera la dimensione massima.".into());
                }
                // a sector table may list one sector many times: a real entry never holds more than the container it is stored in
                if size > fs.len() {
                    return Err(bad());
                }
                let mut data = Vec::new();
                let mut p = at + 0x94;
                while data.len() < size {
                    if (p / 4) % 1024 == 0 { budget.check()? }
                    let block = u32_at(fs, p).filter(|b| *b != 0).ok_or_else(bad)?;
                    let from = block.checked_mul(SECTOR).ok_or_else(bad)?;
                    let part = fs.get(from..(from + SECTOR).min(fs.len())).filter(|s| !s.is_empty()).ok_or_else(bad)?;
                    data.extend_from_slice(part);
                    p += 4;
                }
                data.truncate(size);
                return String::from_utf8(data).map_err(|_| bad());
            }
        }
        at += SECTOR;
    }
    Err("Il contenitore .gpx non contiene una partitura.".into())
}
