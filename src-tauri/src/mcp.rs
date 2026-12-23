use crate::{
    api::{crypt, validate},
    workspace::{atomic, err, Result},
};
use base64::{engine::general_purpose::STANDARD, Engine};
use reqwest::{header::HeaderValue, Client};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
#[cfg(windows)]
use std::os::windows::process::CommandExt;
use std::{
    collections::HashMap,
    io::{BufRead, BufReader, Read, Write},
    path::PathBuf,
    process::{Child, Command, Stdio},
    time::Duration,
};
use tauri::State;
use tokio::sync::{mpsc, Mutex};

const VERSION: &str = "2025-11-25";
const LIMIT: usize = 4 * 1024 * 1024;
#[derive(Clone, Serialize, Deserialize)]
pub struct Server {
    id: String,
    name: String,
    kind: String,
    address: String,
    args: Vec<String>,
    #[serde(default)]
    credential: String,
    #[serde(default)]
    protected: bool,
}
impl Server {
    fn public(mut self) -> Self {
        self.protected = !self.credential.is_empty();
        self.credential.clear();
        self
    }
    fn check(&self) -> Result<()> {
        if self.id.is_empty() || self.name.trim().is_empty() || self.address.trim().is_empty() {
            return Err("Укажите имя и адрес сервера".into());
        }
        match self.kind.as_str() {
            "http" => validate(&self.address),
            "stdio" => {
                let name = self.address.to_ascii_lowercase();
                if name.ends_with(".cmd") || name.ends_with(".bat") {
                    return Err("Укажите исполняемый файл, например node".into());
                }
                if !self.credential.is_empty() {
                    serde_json::from_str::<HashMap<String, String>>(&self.credential).map_err(
                        |_| "Переменные окружения должны быть JSON-объектом со строками",
                    )?;
                }
                Ok(())
            }
            _ => Err("Неизвестный транспорт".into()),
        }
    }
}
pub struct Hub(pub PathBuf, pub Mutex<HashMap<String, Session>>);
impl Hub {
    fn read(&self) -> Result<Vec<Server>> {
        if !self.0.exists() {
            return Ok(vec![]);
        }
        let data = STANDARD
            .decode(std::fs::read(&self.0).map_err(err)?)
            .map_err(err)?;
        serde_json::from_slice(&crypt(&data, false)?).map_err(err)
    }
    fn save(&self, records: &[Server]) -> Result<()> {
        let sealed = crypt(&serde_json::to_vec(records).map_err(err)?, true)?;
        atomic(&self.0, &STANDARD.encode(sealed), false)
    }
}
struct Pipe {
    child: Child,
    rx: mpsc::Receiver<Value>,
}
impl Drop for Pipe {
    fn drop(&mut self) {
        self.child.stdin.take();
        if self.child.try_wait().ok().flatten().is_none() {
            let _ = self.child.kill();
            let _ = self.child.wait();
        }
    }
}
fn launch(s: &Server) -> Result<Pipe> {
    let mut cmd = Command::new(&s.address);
    cmd.args(&s.args)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    #[cfg(windows)]
    cmd.creation_flags(0x08000000);
    // Do not share the IDE's inherited cloud credentials with local tools.
    cmd.env_clear();
    for var in [
        "PATH",
        "HOME",
        "LANG",
        "TMPDIR",
        "USER",
        "SystemRoot",
        "COMSPEC",
        "PATHEXT",
        "USERPROFILE",
        "LOCALAPPDATA",
        "APPDATA",
        "TEMP",
        "TMP",
        "PROGRAMFILES",
        "PROGRAMDATA",
        "HOMEDRIVE",
        "HOMEPATH",
        "USERNAME",
    ] {
        if let Some(value) = std::env::var_os(var) {
            cmd.env(var, value);
        }
    }
    if !s.credential.is_empty() {
        cmd.envs(serde_json::from_str::<HashMap<String, String>>(&s.credential).map_err(err)?);
    }
    let mut child = cmd
        .spawn()
        .map_err(|e| format!("Не удалось запустить MCP · {e}"))?;
    let out = child.stdout.take().unwrap();
    let (tx, rx) = mpsc::channel(24);
    std::thread::spawn(move || {
        let mut lines = BufReader::new(out);
        loop {
            let mut data = vec![];
            match lines
                .by_ref()
                .take((LIMIT + 1) as u64)
                .read_until(b'\n', &mut data)
            {
                Ok(n) if n > 0 && n <= LIMIT => {
                    if let Ok(v) = serde_json::from_slice(&data) {
                        if tx.blocking_send(v).is_err() {
                            break;
                        }
                    }
                }
                _ => break,
            }
        }
    });
    Ok(Pipe { child, rx })
}
enum Transport {
    Stdio(Pipe),
    Http {
        client: Client,
        address: String,
        secret: String,
        session: Option<HeaderValue>,
    },
}
pub struct Session {
    transport: Transport,
    version: String,
    counter: u64,
    tools: Vec<Value>,
}
fn decode(v: &Value) -> Result<Value> {
    if let Some(e) = v.get("error") {
        return Err(e["message"].as_str().unwrap_or("Ошибка JSON-RPC").into());
    }
    v.get("result")
        .cloned()
        .ok_or("Нет результата JSON-RPC".into())
}
impl Session {
    async fn connect(s: &Server) -> Result<Self> {
        s.check()?;
        let transport = if s.kind == "stdio" {
            Transport::Stdio(launch(s)?)
        } else {
            Transport::Http {
                client: Client::builder()
                    .connect_timeout(Duration::from_secs(10))
                    .timeout(Duration::from_secs(90))
                    .redirect(reqwest::redirect::Policy::none())
                    .build()
                    .map_err(err)?,
                address: s.address.clone(),
                secret: s.credential.clone(),
                session: None,
            }
        };
        let mut this = Self {
            transport,
            version: VERSION.into(),
            counter: 0,
            tools: vec![],
        };
        let hello=this.rpc("initialize",json!({"protocolVersion":VERSION,"capabilities":{},"clientInfo":{"name":"Wittera","version":env!("CARGO_PKG_VERSION")}})).await?;
        let version = hello["protocolVersion"]
            .as_str()
            .ok_or("Нет версии протокола MCP")?;
        if !matches!(
            version,
            "2025-11-25" | "2025-06-18" | "2025-03-26" | "2024-11-05"
        ) {
            return Err(format!("Версия MCP {version} не поддерживается"));
        }
        this.version = version.into();
        this.rpc("notifications/initialized", json!({})).await?;
        let mut params = json!({});
        for _ in 0..15 {
            let page = this.rpc("tools/list", params).await?;
            let tools = page["tools"].as_array().ok_or("Нет списка инструментов")?;
            this.tools
                .extend(tools.iter().filter(|v| v["name"].is_string()).cloned());
            let Some(cursor) = page["nextCursor"].as_str().filter(|x| !x.is_empty()) else {
                break;
            };
            params = json!({"cursor":cursor});
        }
        Ok(this)
    }
    async fn rpc(&mut self, method: &str, params: Value) -> Result<Value> {
        self.counter += 1;
        let id = self.counter;
        let notify = method.starts_with("notifications/");
        let mut req = json!({"jsonrpc":"2.0","method":method,"params":params});
        if !notify {
            req["id"] = json!(id)
        }
        match &mut self.transport {
            Transport::Stdio(pipe) => {
                let input = pipe.child.stdin.as_mut().ok_or("MCP отключён")?;
                writeln!(input, "{req}").map_err(err)?;
                input.flush().map_err(err)?;
                if notify {
                    return Ok(Value::Null);
                }
                while let Some(v) = pipe.rx.recv().await {
                    if let Some(method) = v["method"].as_str() {
                        if !v["id"].is_null() {
                            let mut answer = json!({"jsonrpc":"2.0","id":v["id"]});
                            if method == "ping" {
                                answer["result"] = json!({})
                            } else {
                                answer["error"] = json!({"code":-32601,"message":"Unsupported"})
                            }
                            writeln!(input, "{answer}").map_err(err)?;
                        }
                    } else if v["id"] == id {
                        return decode(&v);
                    }
                }
                Err("Процесс MCP завершился или превысил лимит ответа".into())
            }
            Transport::Http {
                client,
                address,
                secret,
                session,
            } => {
                let mut builder = client
                    .post(address.as_str())
                    .header("Accept", "application/json, text/event-stream")
                    .json(&req);
                if method != "initialize" {
                    builder = builder.header("MCP-Protocol-Version", &self.version)
                }
                if !secret.is_empty() {
                    builder = builder.bearer_auth(secret.trim())
                }
                if let Some(token) = session {
                    builder = builder.header("Mcp-Session-Id", token.clone())
                }
                let mut res = builder.send().await.map_err(|_| "Нет соединения с MCP")?;
                if !res.status().is_success() {
                    return Err(format!("MCP · HTTP {}", res.status()));
                }
                if method == "initialize" {
                    *session = res.headers().get("Mcp-Session-Id").cloned()
                }
                if notify {
                    return Ok(Value::Null);
                }
                let sse = res
                    .headers()
                    .get("content-type")
                    .and_then(|v| v.to_str().ok())
                    .unwrap_or_default()
                    .contains("text/event-stream");
                let mut bytes = Vec::new();
                let mut total = 0;
                let mut data = String::new();
                while let Some(chunk) = res.chunk().await.map_err(|_| "Поток MCP прерван")?
                {
                    total += chunk.len();
                    if total > LIMIT {
                        return Err("Ответ MCP превышает 4 МБ".into());
                    }
                    bytes.extend_from_slice(&chunk);
                    if !sse {
                        continue;
                    }
                    while let Some(pos) = bytes.iter().position(|b| *b == b'\n') {
                        let line = String::from_utf8(bytes.drain(..=pos).collect()).map_err(err)?;
                        let line = line.trim_end();
                        if let Some(text) = line.strip_prefix("data:") {
                            data.push_str(text.trim_start());
                            data.push('\n')
                        }
                        if line.is_empty() && !data.is_empty() {
                            let v: Value = serde_json::from_str(&data).map_err(err)?;
                            if v["id"] == id {
                                return decode(&v);
                            }
                            data.clear()
                        }
                    }
                }
                if sse {
                    return Err("Сервер завершил поток без результата".into());
                }
                let v: Value = serde_json::from_slice(&bytes).map_err(|_| "Ожидался JSON-RPC")?;
                if v["id"] != id {
                    return Err("Не совпадает идентификатор ответа".into());
                }
                decode(&v)
            }
        }
    }
    async fn invoke(&mut self, name: &str, args: Value) -> Result<Value> {
        if !args.is_object() || !self.tools.iter().any(|t| t["name"] == name) {
            return Err("Проверьте инструмент и аргументы".into());
        }
        self.rpc("tools/call", json!({"name":name,"arguments":args}))
            .await
    }
}
#[tauri::command]
pub async fn mcp(action: String, id: String, payload: Value, hub: State<'_, Hub>) -> Result<Value> {
    let mut sessions = hub.1.lock().await;
    let mut configs = hub.read()?;
    match action.as_str(){
        "list"=>Ok(Value::Array(configs.into_iter().map(|s|json!({"server":s.clone().public(),"tools":sessions.get(&s.id).map(|c|&c.tools)})).collect())),
        "remove"|"disconnect"=>{
            sessions.remove(&id);
            if action=="remove"{configs.retain(|c|c.id!=id);hub.save(&configs)?;}
            Ok(Value::Null)
        },
        "save"=>{
            let mut s:Server=serde_json::from_value(payload).map_err(err)?;
            if s.id!=id{return Err("Неверный ID".into())}
            if s.credential.is_empty()&&s.protected{
                let old=configs.iter().find(|c|c.id==id).ok_or("Нет сервера")?;
                if old.address!=s.address||old.kind!=s.kind||old.args!=s.args{return Err("При смене адреса или команды введите секрет заново или уберите его".into())}
                s.credential=old.credential.clone();
            }
            s.check()?;
            configs.retain(|c|c.id!=id);configs.push(s);hub.save(&configs)?;
            sessions.remove(&id);
            Ok(Value::Null)
        }
        "connect"=>{
            let s=configs.iter().find(|c|c.id==id).ok_or("Сервер не найден")?;
            let session=tokio::time::timeout(Duration::from_secs(30),Session::connect(s)).await.map_err(|_|"Истекло время подключения MCP")??;
            let response=json!(session.tools);
            sessions.insert(id,session);
            Ok(response)
        }
        "call"=>{
            let s=sessions.get_mut(&id).ok_or("Подключите MCP-сервер")?;
            match tokio::time::timeout(Duration::from_secs(90),s.invoke(payload["name"].as_str().unwrap_or_default(),payload["args"].clone())).await{
                Ok(result)=>result,
                Err(_)=>{sessions.remove(&id);Err("Время вызова истекло. Подключите MCP заново.".into())}
            }
        }
        _=>Err("Неизвестная команда MCP".into())
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn streamable_http_session() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let address = format!("http://{}/mcp", listener.local_addr().unwrap());
        let mock = std::thread::spawn(move || {
            for step in 1..=4 {
                let (mut socket, _) = listener.accept().unwrap();
                socket
                    .set_read_timeout(Some(Duration::from_secs(5)))
                    .unwrap();
                let mut reader = BufReader::new(&socket);
                let mut headers = String::new();
                loop {
                    let mut line = String::new();
                    assert!(reader.read_line(&mut line).unwrap() > 0);
                    if line.trim().is_empty() {
                        break;
                    }
                    headers.push_str(&line.to_lowercase());
                }
                assert!(headers.contains("authorization: bearer test-only"));
                if step != 1 {
                    assert!(headers.contains("mcp-session-id: demo"));
                    assert!(headers.contains("mcp-protocol-version: 2025-11-25"));
                }
                let len = headers
                    .lines()
                    .find_map(|s| s.strip_prefix("content-length: "))
                    .unwrap()
                    .parse::<usize>()
                    .unwrap();
                let mut buf = vec![0; len];
                reader.read_exact(&mut buf).unwrap();
                let req: Value = serde_json::from_slice(&buf).unwrap();
                let (method, res) = match step {
                    1 => (
                        "initialize",
                        json!({"protocolVersion":VERSION,"capabilities":{"tools":{}}}),
                    ),
                    2 => ("notifications/initialized", Value::Null),
                    3 => (
                        "tools/list",
                        json!({"tools":[{"name":"echo","inputSchema":{"type":"object"}}]}),
                    ),
                    _ => (
                        "tools/call",
                        json!({"content":[{"type":"text","text":req["params"]["arguments"]["value"]}]}),
                    ),
                };
                assert_eq!(req["method"], method);
                let payload = json!({"jsonrpc":"2.0","id":req["id"],"result":res});
                let (status, mime, body) = match step {
                    2 => ("202 Accepted", "application/json", String::new()),
                    4 => (
                        "200 OK",
                        "text/event-stream",
                        format!("event: message\r\ndata: {payload}\r\n\r\n"),
                    ),
                    _ => ("200 OK", "application/json", payload.to_string()),
                };
                write!(socket,"HTTP/1.1 {status}\r\nContent-Type: {mime}\r\nMcp-Session-Id: demo\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",body.len()).unwrap();
            }
        });
        let config = Server {
            id: "test".into(),
            kind: "http".into(),
            name: "mock".into(),
            address,
            args: vec![],
            credential: "test-only".into(),
            protected: true,
        };
        tauri::async_runtime::block_on(async {
            let mut session = Session::connect(&config).await.unwrap();
            assert_eq!(
                session
                    .invoke("echo", json!({"value":"Сеанс"}))
                    .await
                    .unwrap()["content"][0]["text"],
                "Сеанс"
            );
        });
        mock.join().unwrap();
    }
    #[test]
    fn stdio_roundtrip() {
        let src = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../example/mcp.mjs");
        let s = Server {
            id: "test".into(),
            kind: "stdio".into(),
            name: "test".into(),
            address: "node".into(),
            args: vec![src.to_string_lossy().to_string()],
            credential: String::new(),
            protected: false,
        };
        tauri::async_runtime::block_on(async {
            let mut session = tokio::time::timeout(Duration::from_secs(6), Session::connect(&s))
                .await
                .unwrap()
                .unwrap();
            assert!(session.invoke("unknown", json!({})).await.is_err());
            assert_eq!(
                session
                    .invoke("word_count", json!({"text":"тест для Wittera"}))
                    .await
                    .unwrap()["content"][0]["text"],
                "3"
            );
        })
    }
}
