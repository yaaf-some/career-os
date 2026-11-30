---
name: "Log router"
status: verified
---

An open source log router written in Rust. It reads from Kafka and writes to object storage.
Backpressure stops the reader when storage is slow, so memory stays under 200 MB at peak load.
