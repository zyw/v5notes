#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    if let Some(data_dir) = v5notes_vault_lib::mcp::stdio_server::parse_mcp_serve_args(std::env::args()) {
        if let Err(err) = v5notes_vault_lib::mcp::stdio_server::run_stdio_server(data_dir) {
            eprintln!("v5notes-vault mcp-serve error: {err}");
            std::process::exit(1);
        }
        return;
    }
    v5notes_vault_lib::run();
}
