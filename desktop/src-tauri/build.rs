use std::path::PathBuf;

fn main() {
    let manifest_dir = PathBuf::from(std::env::var("CARGO_MANIFEST_DIR").expect("CARGO_MANIFEST_DIR"));
    let proto_root = manifest_dir.join("../../proto");
    let proto_dir = proto_root.join("dockview/v1");

    let protos = [
        proto_dir.join("common.proto"),
        proto_dir.join("enrollment.proto"),
        proto_dir.join("system.proto"),
        proto_dir.join("container.proto"),
        proto_dir.join("terminal.proto"),
        proto_dir.join("resources.proto"),
    ];

    for proto in &protos {
        println!("cargo:rerun-if-changed={}", proto.display());
    }
    println!("cargo:rerun-if-changed={}", proto_dir.display());

    tonic_build::configure()
        .build_server(true)
        .build_client(true)
        .compile_protos(&protos, &[proto_root])
        .expect("failed to compile dockview.v1 protobuf contracts");

    tauri_build::build();
}
