///|
fn select_child(
  obj : Json,
  key : String,
  location : String,
) -> Json raise Problem {
  let m = fields(obj, location)
  if m.contains("$ref") {
    raise Unknown(location + " 仅支持 Schema 内的本地引用")
  }
  guard m.get(key) is Some(v) else {
    raise Unknown(
      location + pointer(key) + " 找不到指定的 JSON 请求或响应体",
    )
  }
  v
}

///|
fn body_schema(
  doc : Json,
  label : String,
  direction : String,
  route : String,
  verb : String,
  status : String,
) -> Schema raise Problem {
  if route.is_empty() {
    let defs = match doc {
      Object(m) => {
        if m.contains("openapi") {
          raise Unknown(
            label + " 是 OpenAPI 文档，请指定请求方法与路径",
          )
        }
        fields(
          m.get_or_default("$defs", Json::empty_object()),
          label + "/$defs",
        )
      }
      _ => Map([])
    }
    let ctx : Context = {
      defs,
      prefix: "#/$defs/",
      left: 512,
      material: 65536,
    }
    return decode(ctx, doc, label, 0, 1)
  }
  let root = fields(doc, label)
  guard root.get("openapi") is Some(String(version)) &&
    version.has_prefix("3.1.") &&
    version.length() > 4 &&
    version[4:].iter().all(c => c >= '0' && c <= '9') else {
    raise Unknown(label + " 只支持 OpenAPI 3.1 JSON 文档")
  }
  if root.contains("jsonSchemaDialect") {
    raise Unknown(label + " 不支持自定义 jsonSchemaDialect")
  }
  let components = fields(
    root.get_or_default("components", Json::empty_object()),
    label + "/components",
  )
  let defs = fields(
    components.get_or_default("schemas", Json::empty_object()),
    label + "/components/schemas",
  )
  let parts = ["paths", route, verb.to_lower()]
  if direction == "request" {
    parts.push("requestBody")
  } else {
    parts.push("responses")
    parts.push(status)
  }
  parts.push("content")
  parts.push("application/json")
  parts.push("schema")
  let mut raw = doc
  let mut path = label
  for key in parts {
    raw = select_child(raw, key, path)
    path += pointer(key)
  }
  decode(
    { defs, prefix: "#/components/schemas/", left: 512, material: 65536, },
    raw,
    path,
    0,
    1,
  )
}

///|
priv struct Contract {
  label : String
  request : Result[Schema, Problem]
  response : Result[Schema, Problem]
}

///|
/// Keep each direction independent. An unsupported response must not hide a
/// concrete request witness. A bare schema models both bodies identically.
fn contract(
  text : String,
  label : String,
  route : String,
  verb : String,
  status : String,
) -> Contract {
  fn unreadable(problem : Problem) -> Contract {
    { label, request: Err(problem), response: Err(problem), }
  }
  if text.length() > 131072 {
    return unreadable(Unknown(label + " 超过 131072 个 UTF-16 单元"))
  }
  let doc = @json.parse(
    text,
    reject_duplicate_keys=true,
    preserve_number_repr=true,
  ) catch {
    error =>
      return unreadable(
        Invalid(label + " JSON 解析失败 · " + error.to_string()),
      )
  }
  fn body(direction : String) -> Result[Schema, Problem] {
    let shape = body_schema(doc, label, direction, route, verb, status) catch {
      problem => return Err(problem)
    }
    Ok(shape)
  }
  let request = body("request")
  let response = if route.is_empty() { request } else { body("response") }
  { label, request, response, }
}

///|
fn valid_operation(route : String, verb : String) -> Bool {
  route.has_prefix("/") &&
  ["get", "put", "post", "delete", "options", "head", "patch", "trace"].contains(
    verb.to_lower(),
  )
}

///|
fn report(code : Int32, detail : String, fields : Map[String, Json]) -> Json {
  fields["status"] = Json::string(
    ["compatible", "breaking", "unknown", "invalid"][code],
  )
  fields["code"] = @json.to_json(code)
  fields["detail"] = Json::string(detail)
  Json::object(fields)
}

///|
/// Recheck the proposed counterexample in the actual sending and receiving
/// schemas before exposing the witness to either interface.
fn check_bodies(
  sender : Schema,
  reader : Schema,
  fields : Map[String, Json],
  detail : String,
) -> (Int32, String) {
  guard difference(sender, reader, "") is Some(proof) else {
    return (0, detail)
  }
  let source_accepts = accepts(sender, proof.value)
  let target_accepts = accepts(reader, proof.value)
  if !source_accepts || target_accepts {
    return (2, "候选反例未通过双向复验，结论已撤回")
  }
  fields["witness"] = proof.value
  fields["pointer"] = Json::string(proof.path)
  fields["rule"] = Json::string(proof.rule)
  fields["checks"] = {
    "source": Json::boolean(source_accepts),
    "target": Json::boolean(target_accepts),
  }
  (1, proof.detail)
}

///|
/// Inspect both contracts for malformed input first. Reverse the flow for
/// responses only after resolving which client's and server's bodies apply.
fn exchange(
  client : Contract,
  server : Contract,
  direction : String,
  route : String,
  verb : String,
  status : String,
  rollout~ : Bool,
) -> (Int32, Json) {
  let request = direction == "request"
  let (client_body, server_body, origin, destination) = if request {
    (client.request, server.request, client.label, server.label)
  } else {
    (client.response, server.response, server.label, client.label)
  }
  let fields : Map[String, Json] = {
    "direction": Json::string(direction),
    "source": Json::string(origin),
    "target": Json::string(destination),
  }
  if rollout {
    fields["client"] = Json::string(client.label)
    fields["server"] = Json::string(server.label)
  }
  if !route.is_empty() {
    fields["operation"] = Json::string(verb.to_upper() + " " + route)
    if direction == "response" {
      fields["httpStatus"] = Json::string(status)
    }
  }
  let (code, message) = match (client_body, server_body) {
    (Err(Invalid(reason)), _) | (_, Err(Invalid(reason))) => (3, reason)
    (Err(Unknown(reason)), _) | (_, Err(Unknown(reason))) => (2, reason)
    (Ok(c), Ok(s)) => {
      let client_name = if client.label == "old" {
        "旧客户端"
      } else {
        "新客户端"
      }
      let server_name = match server.label {
        "old" => "旧服务端"
        "new" => "新服务端"
        _ => "过渡服务端"
      }
      if request {
        check_bodies(
          c,
          s,
          fields,
          client_name +
          "能发送的每个 JSON 请求体，都符合" +
          server_name +
          "的约束。",
        )
      } else {
        check_bodies(
          s,
          c,
          fields,
          server_name +
          "能发送的每个 JSON 响应体，都符合" +
          client_name +
          "的约束。",
        )
      }
    }
  }
  if !rollout && code >= 2 {
    return (
      code,
      report(code, message, { "direction": Json::string(direction) }),
    )
  }
  (code, report(code, message, fields))
}

///|
/// Compare the sets of admissible JSON bodies in one direction.
/// Pass an empty route for JSON Schema, or a path, verb and response code
/// to select application/json from two OpenAPI 3.1 operations.
#export_name("compare")
pub fn compare(
  old : String,
  fresh : String,
  direction : String,
  route : String,
  verb : String,
  status : String,
) -> String {
  if direction != "request" && direction != "response" {
    return report(3, "方向必须为 request 或 response", {
      "direction": Json::string(direction),
    }).stringify()
  }
  if !route.is_empty() && !valid_operation(route, verb) {
    return report(3, "请指定以 / 开头的路径和有效的 HTTP 方法", {
      "direction": Json::string(direction),
    }).stringify()
  }
  let client = contract(old, "old", route, verb, status)
  let server = contract(fresh, "new", route, verb, status)
  let (_, value) = exchange(
    client,
    server,
    direction,
    route,
    verb,
    status,
    rollout=false,
  )
  value.stringify()
}
