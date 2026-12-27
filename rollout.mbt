///|
/// A single order is a conjunction. Any witness rules it out even if some
/// other messages remain unknown. Malformed input always takes precedence.
fn rollout_path(
  kind : String,
  clients : Array[Contract],
  server : Contract,
  route : String,
  verb : String,
  status : String,
) -> (Int32, Json) {
  let checks : Array[Json] = []
  let codes : Array[Int32] = []
  for client in clients {
    for direction in ["request", "response"] {
      let (code, check) = exchange(
        client,
        server,
        direction,
        route,
        verb,
        status,
        rollout=true,
      )
      codes.push(code)
      checks.push(check)
    }
  }
  let code = if codes.contains(3) {
    3
  } else if codes.contains(1) {
    1
  } else if codes.contains(2) {
    2
  } else {
    0
  }
  let detail = [
      "混用期间的请求与响应均兼容。", "至少一条消息有确定反例。",
      "部分消息无法判定，仍需人工核对。", "请修正契约中的输入错误。",
    ][code]
  (
    code,
    report(code, detail, {
      "kind": Json::string(kind),
      "checks": Json::array(checks),
    }),
  )
}

///|
/// Compare every mixed-version pair used by a sequential rollout. A bridge
/// is a server installed before the client fleet changes and removed after
/// all clients have upgraded. An empty string omits the bridge path.
#export_name("planRollout")
pub fn plan_rollout(
  old : String,
  fresh : String,
  bridge : String,
  route : String,
  verb : String,
  status : String,
) -> String {
  let http = if status.is_empty() { "200" } else { status }
  let plain = route.is_empty()
  if plain && (!verb.is_empty() || http != "200") {
    return report(
      3,
      "纯 Schema 不接受操作选择，请同时提供路径和方法。",
      { "paths": Json::array([]) },
    ).stringify()
  }
  if !plain &&
    (
      !valid_operation(route, verb) ||
      http.length() != 3 ||
      http < "100" ||
      http > "599" ||
      !http.iter().all(c => c >= '0' && c <= '9')
    ) {
    return report(
      3,
      "请指定 / 开头的路径、有效 HTTP 方法及 100 至 599 的响应码。",
      { "paths": Json::array([]) },
    ).stringify()
  }
  let before = contract(old, "old", route, verb, http)
  let after = contract(fresh, "new", route, verb, http)
  let paths : Array[Json] = []
  let codes : Array[Int32] = []
  fn add(kind : String, clients : Array[Contract], server : Contract) -> Unit {
    let (code, path) = rollout_path(kind, clients, server, route, verb, http)
    codes.push(code)
    paths.push(path)
  }
  add("serverFirst", [before], after)
  add("clientFirst", [after], before)
  if !bridge.is_empty() {
    add(
      "bridge",
      [before, after],
      contract(bridge, "bridge", route, verb, http),
    )
  }
  // Orders are alternatives. An unknown alternative may still be viable.
  let code = if codes.contains(3) {
    3
  } else if codes.contains(0) {
    0
  } else if codes.contains(2) {
    2
  } else {
    1
  }
  let outcome = [
      "至少一种发布顺序兼容。", "每种候选顺序均有确定反例。",
      "尚未找到可确认的兼容顺序，部分检查未知。", "输入错误，修正后再判断发布顺序。",
    ][code]
  let scope = if plain {
    "纯 Schema 同时约束请求与响应，两个方向都必须成立。"
  } else {
    "仅检查所选操作的 JSON 请求体和指定响应码的 JSON 响应体。"
  }
  report(code, outcome + scope, { "paths": Json::array(paths) }).stringify()
}
