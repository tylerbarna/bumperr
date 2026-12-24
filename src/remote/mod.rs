//! The phone remote: a tiny web server for phones on the same network.
//! It only runs while the remote is turned on.

pub mod command;
pub mod crypto;
pub mod net;
mod server;

pub use server::{Event, Remote, PORT};
