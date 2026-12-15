//! Leaving a document's version history: a non-owner detaches a local copy, the owner deletes the history for good.
//! Both can write a backup of the document first, and neither changes the document file: they return the new document
//! and the caller writes it, so a failure on the way leaves the original exactly as it was.

use crate::Result;
use crate::native::{NativeDoc, new_identity, unpack, write_doc};
use std::path::Path;

/// What the owner is told before the destructive operation. Shown verbatim by the confirmation.
pub const OWNER_DELETE_WARNING: &str = "Il repository privato verrà eliminato e l'accesso di chi l'aveva verrà revocato. \
Le copie già scaricate non si possono richiamare: chi le ha le conserva. La tua copia diventa un documento senza cronologia.";

/// The two calls the owner's operation makes on the remote. Task 22 extends this with the rest of the remote policy.
pub trait Remote {
    /// Takes access away from everyone invited. Can be done again by inviting them anew.
    fn revoke_access(&mut self) -> Result<()>;
    /// Deletes the private repository. Cannot be undone.
    fn delete_repository(&mut self) -> Result<()>;
}

/// A backup is the whole document with its history. An existing file of that name is never replaced.
fn write_backup(doc: &NativeDoc, backup: &Path) -> Result<()> {
    if backup.exists() {
        return Err("Esiste già un file con il nome scelto per la copia di sicurezza: scegline un altro.".into());
    }
    write_doc(backup, doc, None).map_err(|e| format!("Non riesco a scrivere la copia di sicurezza: {e}."))?;
    // read back from disk: the backup counts only if it can be opened again
    let bytes = std::fs::read(backup).map_err(|e| e.to_string())?;
    if unpack(&bytes).map_err(|e| format!("La copia di sicurezza non si rilegge: {e}"))? != *doc {
        return Err("La copia di sicurezza riletta non coincide con il documento.".into());
    }
    Ok(())
}

/// A copy with the same musical state, a new identity, no history and no remote. The remote and other collaborators are not reachable from here.
pub fn detach_local(doc: &NativeDoc, backup: Option<&Path>) -> Result<NativeDoc> {
    if let Some(b) = backup {
        write_backup(doc, b)?;
    }
    Ok(NativeDoc { id: new_identity(&doc.id), history: None, ..doc.clone() })
}

/// The owner's destructive operation: revoke access, delete the remote, then turn the owner's copy into an unversioned document.
/// The backup comes first. The reversible step (revoking access) comes before the one that cannot be undone (deleting the
/// repository), so a refusal at either leaves the document versioned and intact. The identity is kept.
pub fn owner_delete(doc: &NativeDoc, remote: &mut dyn Remote, backup: &Path) -> Result<NativeDoc> {
    write_backup(doc, backup)?;
    remote.revoke_access().map_err(|e| format!("Non riesco a revocare l'accesso: {e}. Non è stato cambiato nulla."))?;
    remote.delete_repository().map_err(|e| format!("Non riesco a eliminare il repository: {e}. L'accesso era già stato revocato e il documento resta con la sua cronologia."))?;
    Ok(NativeDoc { history: None, ..doc.clone() })
}
