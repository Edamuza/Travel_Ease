use serde::Serialize;
use serde_json::Value;
use tauri::{plugin::{Builder, TauriPlugin}, Runtime};

#[derive(Serialize)]
struct Failure {
    code: String,
}

type Reply = Result<Value, Failure>;

#[cfg(target_os = "ios")]
mod commands {
    use super::*;
    use serde_json::json;
    use tauri::{plugin::{mobile::PluginInvokeError, PluginHandle}, AppHandle, Manager};

    pub struct Assistant<R: Runtime>(pub PluginHandle<R>);

    impl From<PluginInvokeError> for Failure {
        fn from(error: PluginInvokeError) -> Self {
            let code = match error {
                PluginInvokeError::InvokeRejected(response) => response.code,
                _ => None,
            };
            Self { code: code.unwrap_or_else(|| "bridge".into()) }
        }
    }

    #[tauri::command]
    pub async fn availability<R: Runtime>(app: AppHandle<R>) -> Reply {
        let assistant = app.state::<Assistant<R>>();
        Ok(assistant.0.run_mobile_plugin_async("availability", json!({})).await?)
    }

    #[tauri::command]
    pub async fn ask<R: Runtime>(
        app: AppHandle<R>,
        prompt: String,
        history: Option<Vec<Value>>,
        api_base: String,
        token: String,
    ) -> Reply {
        let assistant = app.state::<Assistant<R>>();
        let payload = json!({"prompt": prompt, "history": history, "apiBase": api_base, "token": token});
        Ok(assistant.0.run_mobile_plugin_async("ask", payload).await?)
    }
}

#[cfg(not(target_os = "ios"))]
mod commands {
    use super::*;

    #[tauri::command]
    pub fn availability() -> Reply {
        Err(Failure { code: "unsupported".into() })
    }

    #[tauri::command]
    pub fn ask() -> Reply {
        Err(Failure { code: "unsupported".into() })
    }
}

#[cfg(target_os = "ios")]
tauri::ios_plugin_binding!(init_plugin_ai_assistant);

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    let builder = Builder::new("ai-assistant")
        .invoke_handler(tauri::generate_handler![commands::availability, commands::ask]);
    #[cfg(target_os = "ios")]
    let builder = builder.setup(|app, api| {
        use tauri::Manager;
        let handle = api.register_ios_plugin(init_plugin_ai_assistant)?;
        app.manage(commands::Assistant(handle));
        Ok(())
    });
    builder.build()
}
