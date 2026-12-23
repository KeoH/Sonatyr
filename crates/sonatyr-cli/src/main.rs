fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    match sonatyr_cli::run_args(&args) {
        Ok(Some(out)) => println!("{out}"),
        Ok(None) => {}
        Err(err) => {
            eprintln!("error: {err}");
            std::process::exit(1);
        }
    }
}
