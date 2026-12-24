//! The phone remote: a tiny web server for phones on the same home network.
//! It only runs while the remote is turned on.

pub mod command;
pub mod crypto;
mod server;

pub use server::{local_address, Event, Remote, PORT};
