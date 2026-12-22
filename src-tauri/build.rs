fn main() {
    println!("cargo:rerun-if-changed=proto");
    let descriptors = protox::compile(["tnbs/agent/v1/agent.proto"], ["proto"])
        .expect("compile tnbs/agent/v1/agent.proto via protox");
    tonic_prost_build::configure()
        .build_client(true)
        .build_server(false)
        .compile_fds(descriptors)
        .expect("generate tonic client for tnbs.agent.v1");
    tauri_build::build();
}
