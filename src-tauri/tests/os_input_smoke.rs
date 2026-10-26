// Real OS input tests. Ignored by default because they move the real cursor and click.
// Run deliberately with: cargo test --test os_input_smoke -- --ignored --test-threads=1 --nocapture
// They expect a test window (see .uda-test/ClickTarget.ps1) at screen position 400,400.
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::thread;
use std::time::{Duration, Instant};
use uda_lib::clicker::config::{ClickerConfig, MouseButton, PositionMode, RepeatMode};
use uda_lib::clicker::engine::{run_clicks, RunOutcome};
use uda_lib::input::enigo_backend::EnigoMouse;
use uda_lib::input::MouseInput;

fn fixed_at_target(button: MouseButton, count: u64) -> ClickerConfig {
    ClickerConfig {
        button,
        interval_ms: 100,
        repeat_mode: RepeatMode::Count,
        repeat_count: count,
        start_delay_ms: 0,
        position_mode: PositionMode::Fixed,
        x: 400,
        y: 400,
    }
}

#[test]
#[ignore]
fn left_fixed_count_completes() {
    let mut input = EnigoMouse::new().expect("enigo init");
    let stop = Arc::new(AtomicBool::new(false));
    let outcome = run_clicks(&mut input, &fixed_at_target(MouseButton::Left, 3), &stop);
    println!("left: {outcome:?}");
    assert!(matches!(outcome, RunOutcome::Completed(s) if s.successful_clicks == 3));
}

#[test]
#[ignore]
fn right_and_middle_buttons_complete() {
    for button in [MouseButton::Right, MouseButton::Middle] {
        let mut input = EnigoMouse::new().expect("enigo init");
        let stop = Arc::new(AtomicBool::new(false));
        let outcome = run_clicks(&mut input, &fixed_at_target(button, 2), &stop);
        println!("{button:?}: {outcome:?}");
        assert!(matches!(outcome, RunOutcome::Completed(s) if s.successful_clicks == 2));
    }
}

/// Current-cursor mode must click where the cursor already is and never teleport it.
/// The configured coordinates point at 5,5, which is outside the test window, so a click
/// recorded inside the window proves the cursor position was used instead.
#[test]
#[ignore]
fn current_cursor_mode_clicks_at_the_cursor() {
    let mut input = EnigoMouse::new().expect("enigo init");
    input
        .move_to(500, 450)
        .expect("move the cursor inside the test window");
    let stop = Arc::new(AtomicBool::new(false));
    let cfg = ClickerConfig {
        position_mode: PositionMode::Current,
        x: 5,
        y: 5,
        repeat_count: 1,
        interval_ms: 100,
        ..fixed_at_target(MouseButton::Left, 1)
    };
    let outcome = run_clicks(&mut input, &cfg, &stop);
    println!("current-cursor: {outcome:?}");
    assert!(matches!(outcome, RunOutcome::Completed(s) if s.successful_clicks == 1));
}

#[test]
#[ignore]
fn start_delay_is_respected() {
    let mut input = EnigoMouse::new().expect("enigo init");
    let stop = Arc::new(AtomicBool::new(false));
    let cfg = ClickerConfig {
        start_delay_ms: 800,
        repeat_count: 1,
        ..fixed_at_target(MouseButton::Left, 1)
    };
    let began = Instant::now();
    let outcome = run_clicks(&mut input, &cfg, &stop);
    let elapsed = began.elapsed();
    println!("delay: {outcome:?} after {elapsed:?}");
    assert!(elapsed >= Duration::from_millis(800));
    assert!(matches!(outcome, RunOutcome::Completed(_)));
}

#[test]
#[ignore]
fn stop_cancels_continuous_real_clicks() {
    let mut input = EnigoMouse::new().expect("enigo init");
    let stop = Arc::new(AtomicBool::new(false));
    let cfg = ClickerConfig {
        repeat_mode: RepeatMode::Continuous,
        ..fixed_at_target(MouseButton::Left, 1)
    };
    let stop_for_timer = Arc::clone(&stop);
    let timer = thread::spawn(move || {
        thread::sleep(Duration::from_millis(500));
        let requested = Instant::now();
        stop_for_timer.store(true, Ordering::Relaxed);
        requested
    });
    let outcome = run_clicks(&mut input, &cfg, &stop);
    let stopped_at = Instant::now();
    let requested = timer.join().unwrap();
    println!(
        "continuous: {outcome:?}, stop latency {:?}",
        stopped_at.duration_since(requested)
    );
    assert!(matches!(outcome, RunOutcome::Stopped(s) if s.successful_clicks > 0));
    assert!(stopped_at.duration_since(requested) < Duration::from_millis(200));
}
