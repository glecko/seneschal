//! What the worker of the DM window asks for. It waits for most answers, as a program does for its files.

use std::path::Path;

use serde_json::{Value, json};
use tauri::{
    AppHandle, Manager, UriSchemeContext, UriSchemeResponder, Url, Wry,
    http::{Request, Response},
};

use crate::{Dm, files, media, print, system, tv};

pub type Answer = Result<Value, String>;

/// `http://core.localhost/<what>?word=…&args=…`, with anything long in the body.
pub fn answer(context: UriSchemeContext<'_, Wry>, request: Request<Vec<u8>>, responder: UriSchemeResponder) {
    let app = context.app_handle().clone();
    let from_dm = context.webview_label() == "dm";
    std::thread::spawn(move || {
        let (status, answer) = match read(&app, from_dm, &request).and_then(|(what, args)| call(&app, &what, &args, request.body())) {
            Ok(value) => (200, value),
            Err(error) => (500, json!(error)),
        };
        let response = Response::builder()
            .status(status)
            .header("Access-Control-Allow-Origin", "*")
            .header("Content-Type", "application/json")
            .body(answer.to_string().into_bytes());
        responder.respond(response.expect("the headers are right"));
    });
}

/// Pages inside a page, such as the player of YouTube, could reach this too: they do not know the word.
fn read(app: &AppHandle, from_dm: bool, request: &Request<Vec<u8>>) -> Result<(String, Value), String> {
    let url = Url::parse(&request.uri().to_string()).map_err(say)?;
    let find = |name: &str| url.query_pairs().find(|(key, _)| key == name).map(|(_, value)| value.into_owned());
    if !from_dm || !find("word").is_some_and(|word| app.state::<Dm>().knows(&word)) {
        return Err("refused".into());
    }
    let args = find("args").map_or(Ok(Value::Null), |args| serde_json::from_str(&args)).map_err(say)?;
    Ok((url.path().trim_matches('/').into(), args))
}

pub fn say(error: impl std::fmt::Display) -> String {
    error.to_string()
}

fn call(app: &AppHandle, what: &str, args: &Value, body: &[u8]) -> Answer {
    let text = |name: &str| args[name].as_str().ok_or_else(|| format!("{what} needs {name}"));
    let path = || text("path").map(Path::new);
    let sent = || serde_json::from_slice::<Value>(body).map_err(say);
    let done = |result: Result<(), String>| result.map(|()| Value::Null);
    match what {
        "start" => {
            files::unwatch_all(app);
            Ok(json!({ "root": crate::root(), "data": crate::data() }))
        }
        "list" => files::list(path()?),
        "folders" => files::folders(path()?),
        "read" => Ok(files::read(args["paths"].as_array().ok_or("read needs paths")?)),
        "base64" => files::base64(path()?),
        "exists" => Ok(json!(path()?.exists())),
        "folder" => done(std::fs::create_dir_all(path()?).map_err(say)),
        "write" => done(files::write_atomically(path()?, body).map_err(say)),
        "add" => done(files::add(path()?, body).map_err(say)),
        "tidy" => done(files::tidy(path()?).map_err(say)),
        "trash" => done(system::trash(path()?)),
        "hash" => Ok(json!(files::hash(body))),
        "watch" => done(files::watch(app, path()?)),
        "unwatch" => done(files::unwatch(app, path()?)),
        "tokens" => done(media::learn(app, &sent()?)),
        "tv" => done(tv::show(app, sent()?)),
        "toggleTv" => done(tv::toggle(app).map_err(say)),
        "copy" => done(system::copy(&sent()?)),
        "openLink" => done(system::open_link(text("url")?)),
        "openFolder" => done(system::open_folder(path()?)),
        "chooseFolder" => system::choose_folder(app, text("title")?, text("button")?, args["start"].as_str()),
        "print/open" => done(print::open(app)),
        "print/draw" => print::draw(app, path()?, args, sent()?),
        "print/close" => done(print::close(app)),
        "fail" => {
            system::complain(text("title")?, text("text")?);
            app.exit(1);
            Ok(Value::Null)
        }
        // Everything is saved.
        "closed" => {
            app.exit(0);
            Ok(Value::Null)
        }
        _ => Err(format!("nobody knows how to {what}")),
    }
}
