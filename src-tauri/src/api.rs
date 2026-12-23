#[cfg(target_os = "macos")]
pub(crate) use crate::keychain::crypt;
use crate::workspace::{atomic, err, Result};
use base64::{engine::general_purpose::STANDARD, Engine};
use reqwest::{Client, Url};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{fs, path::PathBuf, sync::Mutex, time::Duration};
use tauri::{ipc::Channel, State};
use tokio::sync::oneshot;
#[cfg(windows)]
use windows_sys::Win32::{Foundation::LocalFree, Security::Cryptography::*};

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Profile {
    id: String,
    pub name: String,
    endpoint: String,
    model: String,
    #[serde(default)]
    has_key: bool,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    sealed: String,
}
pub struct Vault(pub PathBuf, pub Mutex<()>);
#[derive(Default)]
pub struct Request(pub Mutex<Option<(String, oneshot::Sender<()>)>>);
#[cfg(windows)]
pub(crate) fn crypt(bytes: &[u8], protect: bool) -> Result<Vec<u8>> {
    use std::ptr::{null, null_mut};
    let raw = CRYPT_INTEGER_BLOB {
        cbData: bytes.len() as u32,
        pbData: bytes.as_ptr() as *mut _,
    };
    let mut out = CRYPT_INTEGER_BLOB {
        cbData: 0,
        pbData: null_mut(),
    };
    // DPAPI owns the result and requires LocalFree after the copy.
    unsafe {
        let ok = if protect {
            CryptProtectData(
                &raw,
                null(),
                null(),
                null(),
                null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut out,
            )
        } else {
            CryptUnprotectData(
                &raw,
                null_mut(),
                null(),
                null(),
                null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut out,
            )
        };
        if ok == 0 {
            return Err("Windows не удалось обработать ключ. Введите его заново.".into());
        }
        let result = std::slice::from_raw_parts(out.pbData, out.cbData as usize).to_vec();
        LocalFree(out.pbData as _);
        Ok(result)
    }
}
pub(crate) fn validate(endpoint: &str) -> Result<()> {
    let url = Url::parse(endpoint).map_err(|_| "Проверьте базовый URL")?;
    let local = matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"));
    if !(url.scheme() == "https" || (url.scheme() == "http" && local))
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return Err(
            "Нужен HTTPS без параметров и пароля. HTTP доступен только на localhost.".into(),
        );
    }
    Ok(())
}
impl Vault {
    fn load(&self) -> Result<Vec<Profile>> {
        let _lock = self.1.lock().unwrap();
        if !self.0.exists() {
            return Ok(vec![]);
        }
        serde_json::from_slice(&fs::read(&self.0).map_err(err)?).map_err(err)
    }
    fn save(&self, v: &[Profile]) -> Result<()> {
        let _lock = self.1.lock().unwrap();
        atomic(&self.0, &serde_json::to_string(v).map_err(err)?, false)
    }
    fn find(&self, id: &str) -> Result<Profile> {
        self.load()?
            .into_iter()
            .find(|p| p.id == id)
            .ok_or("Настройте подключение к модели".into())
    }
}
impl Profile {
    fn public(mut self) -> Self {
        self.has_key = !self.sealed.is_empty();
        self.sealed.clear();
        self
    }
    fn request(&self, suffix: &str, post: bool) -> Result<reqwest::RequestBuilder> {
        validate(&self.endpoint)?;
        let client = Client::builder()
            .connect_timeout(Duration::from_secs(12))
            .timeout(Duration::from_secs(if post { 180 } else { 20 }))
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .map_err(err)?;
        let url = format!("{}/{}", self.endpoint, suffix);
        let mut req = if post {
            client.post(url)
        } else {
            client.get(url)
        };
        if !self.sealed.is_empty() {
            let key =
                String::from_utf8(crypt(&STANDARD.decode(&self.sealed).map_err(err)?, false)?)
                    .map_err(err)?;
            req = req.bearer_auth(key)
        }
        Ok(req)
    }
}
#[tauri::command]
pub fn profiles(vault: State<Vault>) -> Result<Vec<Profile>> {
    Ok(vault.load()?.into_iter().map(Profile::public).collect())
}
#[tauri::command]
pub fn save_profile(
    mut profile: Profile,
    key: Option<String>,
    vault: State<Vault>,
) -> Result<Profile> {
    profile.endpoint = profile.endpoint.trim().trim_end_matches('/').into();
    validate(&profile.endpoint)?;
    if profile.id.is_empty() || profile.name.trim().is_empty() || profile.model.trim().is_empty() {
        return Err("Укажите название и модель".into());
    }
    let mut all = vault.load()?;
    let old = all.iter().find(|p| p.id == profile.id);
    profile.sealed = match key {
        Some(k) if k.trim().is_empty() => String::new(),
        Some(k) => STANDARD.encode(crypt(k.trim().as_bytes(), true)?),
        None => match old {
            Some(p) if p.endpoint != profile.endpoint && !p.sealed.is_empty() => {
                return Err("Для другого адреса введите ключ заново или уберите его".into())
            }
            Some(p) => p.sealed.clone(),
            None => String::new(),
        },
    };
    all.retain(|p| p.id != profile.id);
    all.push(profile.clone());
    vault.save(&all)?;
    Ok(profile.public())
}
#[tauri::command]
pub fn delete_profile(id: String, vault: State<Vault>) -> Result<()> {
    let mut all = vault.load()?;
    all.retain(|p| p.id != id);
    vault.save(&all)
}
async fn send(req: reqwest::RequestBuilder) -> Result<reqwest::Response> {
    let res = req.send().await.map_err(|e| {
        if e.is_timeout() {
            "Время ожидания истекло"
        } else {
            "Не удалось подключиться. Проверьте адрес и сеть."
        }
    })?;
    if !res.status().is_success() {
        let msg = match res.status().as_u16() {
            401 | 403 => "Проверьте API-ключ и доступ к модели",
            429 => "Лимит запросов или квота исчерпаны",
            404 | 400 | 422 => "Проверьте имя модели, адрес и поддержку запроса",
            402 => "Недостаточно средств на счёте",
            _ => "Провайдер отклонил запрос",
        };
        return Err(format!("HTTP {} · {msg}", res.status().as_u16()));
    }
    Ok(res)
}
#[tauri::command]
pub async fn check_profile(id: String, vault: State<'_, Vault>) -> Result<Vec<String>> {
    let data: Value = send(vault.find(&id)?.request("models", false)?)
        .await?
        .json()
        .await
        .map_err(|_| "Неверный ответ /models")?;
    Ok(data["data"]
        .as_array()
        .ok_or("Нет списка моделей")?
        .iter()
        .filter_map(|v| v["id"].as_str().map(str::to_string))
        .take(2500)
        .collect())
}
#[derive(Serialize, Deserialize)]
pub struct Message {
    role: String,
    content: String,
}
fn chunk_text(data: &str) -> Result<String> {
    let value: Value = serde_json::from_str(data).map_err(|_| "Некорректный ответ модели")?;
    if value.get("error").is_some() {
        return Err("Ошибка генерации на стороне провайдера".into());
    }
    let choice = &value["choices"][0];
    Ok(choice["delta"]["content"]
        .as_str()
        .or_else(|| choice["message"]["content"].as_str())
        .unwrap_or_default()
        .into())
}

pub(crate) async fn vision_response(
    vault: &Vault,
    profile: &str,
    rules: &str,
    prompt: &str,
    image: &str,
) -> Result<String> {
    let p = vault.find(profile)?;
    let body = json!({"model":p.model,"stream":false,"messages":[
        {"role":"system","content":rules},
        {"role":"user","content":[
            {"type":"text","text":prompt},
            {"type":"image_url","image_url":{"url":image}}
        ]}
    ]});
    let mut res = send(p.request("chat/completions", true)?.json(&body)).await?;
    let mut data = Vec::new();
    while let Some(bytes) = res
        .chunk()
        .await
        .map_err(|_| "Не удалось получить ответ модели")?
    {
        if data.len() + bytes.len() > 256 * 1024 {
            return Err("Слишком большой ответ модели".into());
        }
        data.extend_from_slice(&bytes);
    }
    chunk_text(std::str::from_utf8(&data).map_err(err)?)
}
async fn stream(req: reqwest::RequestBuilder, on_chunk: Channel<String>) -> Result<()> {
    let mut res = send(req).await?;
    let json = res
        .headers()
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .contains("application/json");
    let mut buf = Vec::new();
    let mut total = 0;
    let mut emitted = false;
    while let Some(bytes) = res.chunk().await.map_err(|_| "Поток ответа прерван")?
    {
        total += bytes.len();
        if total > 16_000_000 {
            return Err("Превышен размер ответа".into());
        }
        buf.extend_from_slice(&bytes);
        if json {
            continue;
        }
        let mut used = 0;
        for (i, c) in buf.iter().enumerate() {
            if *c != b'\n' {
                continue;
            }
            let line = std::str::from_utf8(&buf[used..i]).map_err(err)?.trim();
            used = i + 1;
            let Some(data) = line.strip_prefix("data:").map(str::trim) else {
                continue;
            };
            if data == "[DONE]" {
                return if emitted {
                    Ok(())
                } else {
                    Err("Модель вернула пустой ответ".into())
                };
            }
            if data.is_empty() {
                continue;
            }
            let s = chunk_text(data)?;
            if !s.is_empty() {
                on_chunk.send(s).map_err(err)?;
                emitted = true
            }
        }
        buf.drain(..used);
    }
    if !buf.is_empty() {
        let data = std::str::from_utf8(&buf)
            .map_err(err)?
            .trim()
            .trim_start_matches("data:")
            .trim();
        if !data.is_empty() && data != "[DONE]" {
            let s = chunk_text(data)?;
            if !s.is_empty() {
                on_chunk.send(s).map_err(err)?;
                emitted = true
            }
        }
    }
    if emitted {
        Ok(())
    } else {
        Err("Провайдер не вернул текст ответа".into())
    }
}
#[tauri::command]
pub fn cancel(state: State<Request>) {
    if let Some((_, tx)) = state.0.lock().unwrap().take() {
        let _ = tx.send(());
    }
}
#[tauri::command]
pub async fn complete(
    id: String,
    model: String,
    messages: Vec<Message>,
    on_chunk: Channel<String>,
    vault: State<'_, Vault>,
    state: State<'_, Request>,
) -> Result<()> {
    let p = vault.find(&id)?;
    let req = p
        .request("chat/completions", true)?
        .json(&json!({"model":model,"messages":messages,"stream":true}));
    let (tx, rx) = oneshot::channel();
    let token = format!("{:?}", std::time::Instant::now());
    *state.0.lock().unwrap() = Some((token.clone(), tx));
    let result =
        tokio::select! {_ = rx => Err("Запрос остановлен".into()), r=stream(req,on_chunk)=>r};
    let mut lock = state.0.lock().unwrap();
    if lock.as_ref().is_some_and(|(t, _)| t == &token) {
        lock.take();
    }
    result
}
async fn local_models(port: u16, provider: &str) -> Vec<Value> {
    let url = format!("http://127.0.0.1:{port}/v1");
    let Ok(client) = Client::builder()
        .no_proxy()
        .timeout(Duration::from_secs(3))
        .redirect(reqwest::redirect::Policy::none())
        .build()
    else {
        return vec![];
    };
    let Ok(mut response) = client.get(format!("{url}/models")).send().await else {
        return vec![];
    };
    if !response.status().is_success() {
        return vec![];
    }
    let mut bytes = Vec::new();
    while let Ok(Some(chunk)) = response.chunk().await {
        if bytes.len() + chunk.len() > 2_000_000 {
            return vec![];
        }
        bytes.extend_from_slice(&chunk);
    }
    let Ok(data) = serde_json::from_slice::<Value>(&bytes) else {
        return vec![];
    };
    let Some(models) = data["data"].as_array() else {
        return vec![];
    };
    models
        .iter()
        .filter_map(|v| v["id"].as_str())
        .take(500)
        .map(|model| json!({"name":provider,"model":model,"endpoint":url}))
        .collect()
}
#[tauri::command]
pub async fn discover_local() -> Vec<Value> {
    let (a, b, c) = tokio::join!(
        local_models(11434, "Ollama"),
        local_models(1234, "LM Studio"),
        local_models(8080, "llama.cpp")
    );
    [a, b, c].concat()
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn discover_local_model() {
        use std::io::{BufRead, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let mock = std::thread::spawn(move || {
            let (mut conn, _) = listener.accept().unwrap();
            let mut req = std::io::BufReader::new(&conn);
            let mut line = String::new();
            req.read_line(&mut line).unwrap();
            assert!(line.starts_with("GET /v1/models "));
            while !line.trim().is_empty() {
                line.clear();
                req.read_line(&mut line).unwrap();
            }
            let body = r#"{"data":[{"id":"local-model"}]}"#;
            write!(conn,"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{body}",body.len()).unwrap();
        });
        let models = tauri::async_runtime::block_on(local_models(port, "Test"));
        assert_eq!(models[0]["model"], "local-model");
        mock.join().unwrap();
    }
    #[test]
    fn local_stream_roundtrip() {
        use std::{
            io::{Read, Write},
            net::TcpListener,
            sync::Arc,
        };
        use tauri::ipc::InvokeResponseBody;
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let mock = std::thread::spawn(move || {
            let (mut socket, _) = listener.accept().unwrap();
            socket
                .set_read_timeout(Some(Duration::from_secs(5)))
                .unwrap();
            let mut request = Vec::new();
            let mut data = [0u8; 2048];
            while !request.ends_with(b"{}") {
                let n = socket.read(&mut data).unwrap();
                assert!(n > 0);
                request.extend_from_slice(&data[..n]);
            }
            let request = String::from_utf8(request).unwrap().to_lowercase();
            assert!(request.starts_with("post /v1/chat/completions "));
            assert!(request.contains("authorization: bearer test-only"));
            let body="data: {\"choices\":[{\"delta\":{\"content\":\"Привет\"}}]}\r\n\r\ndata: {\"choices\":[{\"delta\":{\"content\":\"!\"}}]}\n\ndata: [DONE]\n\n";
            write!(socket,"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",body.len()).unwrap();
            let mid = body.find('П').unwrap() + 1;
            socket.write_all(&body.as_bytes()[..mid]).unwrap();
            std::thread::sleep(Duration::from_millis(40));
            socket.write_all(&body.as_bytes()[mid..]).unwrap();
        });
        let p = Profile {
            id: "test".into(),
            name: "mock".into(),
            model: "test".into(),
            endpoint: format!("http://{addr}/v1"),
            has_key: true,
            sealed: STANDARD.encode(crypt(b"test-only", true).unwrap()),
        };
        let output = Arc::new(Mutex::new(String::new()));
        let sink = output.clone();
        let channel = Channel::new(move |result| {
            if let InvokeResponseBody::Json(raw) = result {
                sink.lock()
                    .unwrap()
                    .push_str(&serde_json::from_str::<String>(&raw).unwrap());
            }
            Ok(())
        });
        tauri::async_runtime::block_on(async {
            stream(
                p.request("chat/completions", true)
                    .unwrap()
                    .json(&json!({})),
                channel,
            )
            .await
            .unwrap();
        });
        mock.join().unwrap();
        assert_eq!(&*output.lock().unwrap(), "Привет!");
        assert!(!serde_json::to_string(&p.public())
            .unwrap()
            .contains("sealed"));
    }
    #[test]
    fn encryption() {
        let data = b"wittera-test-token";
        let bytes = crypt(data, true).unwrap();
        assert_ne!(bytes, data);
        assert_eq!(crypt(&bytes, false).unwrap(), data);
    }
    #[test]
    fn endpoints() {
        for url in [
            "https://api.openai.com/v1",
            "http://localhost:11434/v1",
            "http://127.0.0.1:1234/v1",
        ] {
            assert!(validate(url).is_ok())
        }
        for url in [
            "http://example.org",
            "https://user:test@host",
            "file:///secrets",
            "https://host?key=test",
        ] {
            assert!(validate(url).is_err())
        }
    }
    #[test]
    fn deltas() {
        assert_eq!(
            chunk_text(r#"{"choices":[{"delta":{"content":"Привет"}}]}"#).unwrap(),
            "Привет"
        );
        assert!(chunk_text(r#"{"error":{"code":404}}"#).is_err());
    }
}
