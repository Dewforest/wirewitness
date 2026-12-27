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
fn document(
  text : String,
  label : String,
  direction : String,
  route : String,
  verb : String,
  status : String,
) -> Schema raise Problem {
  if text.length() > 131072 {
    raise Unknown(label + " 超过 131072 个 UTF-16 单元")
  }
  let doc = @json.parse(
    text,
    reject_duplicate_keys=true,
    preserve_number_repr=true,
  ) catch {
    error => raise Invalid(label + " JSON 解析失败 · " + error.to_string())
  }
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
    version.has_prefix("3.1.") else {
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
fn analyze(
  old : String,
  fresh : String,
  direction : String,
  route : String,
  verb : String,
  status : String,
) -> Json raise Problem {
  if direction != "request" && direction != "response" {
    raise Invalid("方向必须为 request 或 response")
  }
  if !route.is_empty() &&
    (
      !route.has_prefix("/") ||
      !["get", "put", "post", "delete", "options", "head", "patch", "trace"].contains(
        verb.to_lower(),
      )
    ) {
    raise Invalid("请指定以 / 开头的路径和有效的 HTTP 方法")
  }
  let before = document(old, "old", direction, route, verb, status)
  let after = document(fresh, "new", direction, route, verb, status)
  let (sender, reader, origin, destination) = if direction == "request" {
    (before, after, "old", "new")
  } else {
    (after, before, "new", "old")
  }
  let parts : Map[String, Json] = {
    "direction": Json::string(direction),
    "source": Json::string(origin),
    "target": Json::string(destination),
  }
  if !route.is_empty() {
    parts["operation"] = Json::string(verb.to_upper() + " " + route)
    if direction == "response" {
      parts["httpStatus"] = Json::string(status)
    }
  }
  match difference(sender, reader, "") {
    None => {
      parts["status"] = Json::string("compatible")
      parts["code"] = @json.to_json(0)
      parts["detail"] = Json::string(
        if direction == "request" {
          "旧客户端能发送的每个 JSON 请求体，都符合新服务端的约束。"
        } else {
          "新服务端能发送的每个 JSON 响应体，都符合旧客户端的约束。"
        },
      )
    }
    Some(proof) => {
      let source_accepts = accepts(sender, proof.value)
      let target_accepts = accepts(reader, proof.value)
      if !source_accepts || target_accepts {
        raise Unknown("候选反例未通过双向复验，结论已撤回")
      }
      parts["status"] = Json::string("breaking")
      parts["code"] = @json.to_json(1)
      parts["witness"] = proof.value
      parts["pointer"] = Json::string(proof.path)
      parts["rule"] = Json::string(proof.rule)
      parts["detail"] = Json::string(proof.detail)
      parts["checks"] = {
        "source": Json::boolean(source_accepts),
        "target": Json::boolean(target_accepts),
      }
    }
  }
  Json::object(parts)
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
  let report : Json = analyze(old, fresh, direction, route, verb, status) catch {
    Unknown(reason) =>
      {
        "status": "unknown",
        "code": 2,
        "direction": Json::string(direction),
        "detail": Json::string(reason),
      }
    Invalid(reason) =>
      {
        "status": "invalid",
        "code": 3,
        "direction": Json::string(direction),
        "detail": Json::string(reason),
      }
  }
  report.stringify()
}
