//! The master key stays in the user's login keychain. The on-disk vaults
//! contain only versioned ciphertext and fresh AES-GCM nonces.
use crate::workspace::Result;
use ring::{
    aead::{self, Aad, LessSafeKey, Nonce, UnboundKey},
    rand::{SecureRandom, SystemRandom},
};
use security_framework::passwords::{get_generic_password, set_generic_password};
use std::sync::Mutex;
static STORE: Mutex<()> = Mutex::new(());
const SERVICE: &str = "dev.wittera.ide";
const FAILED: &str =
    "Не удалось открыть хранилище Wittera. Проверьте доступ к Связке ключей macOS.";
const PREFIX: &[u8] = b"WIT1";
fn master(protect: bool) -> Result<LessSafeKey> {
    let _guard = STORE.lock().map_err(|_| FAILED)?;
    let account = if cfg!(test) {
        "test-vault-key-v1"
    } else {
        "vault-key-v1"
    };
    let raw = match get_generic_password(SERVICE, account) {
        Ok(bytes) => bytes,
        Err(e) if e.code() == -25300 && protect => {
            let mut secret = [0; 32];
            SystemRandom::new().fill(&mut secret).map_err(|_| FAILED)?;
            set_generic_password(SERVICE, account, &secret).map_err(|_| FAILED)?;
            secret.to_vec()
        }
        Err(_) => return Err(FAILED.into()),
    };
    Ok(LessSafeKey::new(
        UnboundKey::new(&aead::AES_256_GCM, &raw).map_err(|_| FAILED)?,
    ))
}
pub(crate) fn crypt(bytes: &[u8], protect: bool) -> Result<Vec<u8>> {
    let key = master(protect)?;
    if protect {
        let mut nonce = [0u8; 12];
        SystemRandom::new().fill(&mut nonce).map_err(|_| FAILED)?;
        let mut body = bytes.to_vec();
        key.seal_in_place_append_tag(
            Nonce::assume_unique_for_key(nonce),
            Aad::from(PREFIX),
            &mut body,
        )
        .map_err(|_| FAILED)?;
        Ok([PREFIX, &nonce, &body].concat())
    } else {
        let input = bytes
            .strip_prefix(PREFIX)
            .filter(|v| v.len() >= 28)
            .ok_or(FAILED)?;
        let (nonce, ciphertext) = input.split_at(12);
        let mut body = ciphertext.to_vec();
        let data = key
            .open_in_place(
                Nonce::try_assume_unique_for_key(nonce).map_err(|_| FAILED)?,
                Aad::from(PREFIX),
                &mut body,
            )
            .map_err(|_| FAILED)?;
        Ok(data.to_vec())
    }
}
