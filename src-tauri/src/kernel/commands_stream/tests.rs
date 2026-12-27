use super::*;
use crate::mcp_tools_server::ActiveTurns;

#[tokio::test]
async fn closed_channel_does_not_stop_an_active_turn() {
    let turns = ActiveTurns::default();
    let lease = turns.bind("thread", &mut Default::default());
    let mut events = 0;
    let stream = tokio_stream::iter((0..3).map(|_| {
        events += 1;
        Ok(ThreadEvent {
            thread_id: "thread".into(),
            payload: Some(thread_event::Payload::UserMessage(UserMessage::default())),
            ..Default::default()
        })
    }));
    let channel = Channel::new(|_| Err(std::io::Error::other("页面已关闭").into()));
    let error = forward_events(stream, &channel, Some(lease), || {})
        .await
        .unwrap_err();
    assert!(error.contains("页面已关闭"));
    assert_eq!(events, 3);
}

#[tokio::test]
async fn grpc_error_is_reported_before_first_packet() {
    let stream = tokio_stream::iter([Err(tonic::Status::cancelled("停止"))]);
    let channel = Channel::new(|_| Ok(()));
    let result = forward_events(stream, &channel, None, || {
        panic!("启动失败不应通知线程变化")
    })
    .await;
    assert!(result.unwrap_err().contains("CANCELLED"));
}
