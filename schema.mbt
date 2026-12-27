// Bounds are capped on input. The two sentinels stand strictly outside
// every user-supplied boundary and are never emitted as a finite limit.

///|
const INF = 10000001

///|
priv enum Schema {
  AnyValue
  Choice(Array[Json], String)
  Scalar(String, Int32, Int32)
  RecordShape(Map[String, Schema], Array[String], Bool)
  ListShape(Schema, Int32, Int32)
}

///|
priv suberror Problem {
  Unknown(String)
  Invalid(String)
}

///|
fn pointer(key : String) -> String {
  "/" + key.replace_all(old="~", new="~0").replace_all(old="/", new="~1")
}

///|
fn fields(value : Json, path : String) -> Map[String, Json] raise Problem {
  guard value is Object(m) else { raise Invalid(path + " 应为 JSON 对象") }
  m
}

///|
fn integer(value : Json, path : String) -> Int32 raise Problem {
  guard value is Number(n, repr~) else { raise Invalid(path + " 应为整数") }
  if n < -10000000.0 || n > 10000000.0 || n != n.to_int().to_double() {
    raise Unknown(
      path + " 仅支持绝对值不超过 1000 万的整数边界或枚举值",
    )
  }
  if repr is Some(text) && text != n.to_int().to_string() && text != "-0" {
    raise Unknown(
      path + " 请用十进制整数，避免小数与指数精度歧义",
    )
  }
  n.to_int()
}

///|
fn bounds(
  m : Map[String, Json],
  path : String,
  low : String,
  high : String,
  cap : Int32,
) -> (Int32, Int32) raise Problem {
  let floor = if low == "minimum" { -INF } else { 0 }
  let lo = match m.get(low) {
    Some(i) => integer(i, path + pointer(low))
    None => floor
  }
  let hi = match m.get(high) {
    Some(i) => integer(i, path + pointer(high))
    None => INF
  }
  if lo < floor || hi < floor {
    raise Invalid(path + " 长度不能为负数")
  }
  if lo > cap || (hi != INF && hi > cap) {
    raise Unknown(path + " 的长度超出构造预算 \{cap}")
  }
  if lo > hi {
    raise Unknown(path + " 下界大于上界，无法生成有效样本")
  }
  (lo, hi)
}

///|
fn finite_domain(
  base : Schema,
  raw : Array[Json],
  path : String,
  keyword : String,
) -> Schema raise Problem {
  if raw.is_empty() {
    raise Invalid(path + " 枚举为空")
  }
  if raw.length() > 32 {
    raise Unknown(path + " 枚举超过 32 个值")
  }
  let seen : Array[Json] = []
  let legal : Array[Json] = []
  for item in raw {
    match item {
      Object(_) | Array(_) => raise Unknown(path + " 只支持标量枚举")
      Number(_, ..) => ignore(integer(item, path))
      _ => ()
    }
    if seen.contains(item) {
      raise Invalid(path + " 枚举值重复")
    }
    seen.push(item)
    if accepts(base, item) {
      legal.push(item)
    }
  }
  if legal.is_empty() {
    raise Unknown(path + " 没有满足约束的枚举值")
  }
  Choice(legal, keyword)
}

///|
priv struct Context {
  defs : Map[String, Json]
  prefix : String
  mut left : Int32
  mut material : Int32
}

///|
fn decode(
  ctx : Context,
  raw : Json,
  path : String,
  depth : Int32,
  copies : Int32,
) -> Schema raise Problem {
  ctx.left -= 1
  ctx.material -= copies * (path.length() + 8)
  if ctx.material < 0 {
    raise Unknown(path + " 结构超出构造预算")
  }
  if depth > 12 || ctx.left < 0 || copies > 256 {
    raise Unknown(
      path + " 结构过深、循环引用或超出样本构造预算",
    )
  }
  if raw is True {
    return AnyValue
  }
  if raw is False {
    raise Unknown(path + " 暂不推断恒假 Schema 的空值域")
  }
  let m = fields(raw, path)
  let kind = match m.get("type") {
    Some(String("")) => raise Invalid(path + "/type 不能为空")
    Some(String(t)) => t
    Some(Array(_)) => raise Unknown(path + "/type 暂不支持联合类型")
    Some(_) => raise Invalid(path + "/type 应为单一类型名")
    None => ""
  }
  let keys = match kind {
    "object" => ["properties", "required", "additionalProperties"]
    "array" => ["items", "minItems", "maxItems"]
    "integer" | "number" => ["minimum", "maximum"]
    "string" => ["minLength", "maxLength"]
    "boolean" | "null" | "" => []
    _ => raise Unknown(path + "/type 不支持类型 " + kind)
  }
  for key in m.keys() {
    if ["title", "description", "default", "examples", "$comment"].contains(key) {
      continue
    }
    if key == "$schema" &&
      m.get(key) ==
      Some(Json::string("https://json-schema.org/draft/2020-12/schema")) {
      continue
    }
    if key == "$defs" && depth == 0 && ctx.prefix == "#/$defs/" {
      continue
    }
    if m.contains("$ref") {
      if key != "$ref" {
        raise Unknown(path + " 不支持 $ref 与其他断言并列")
      }
      continue
    }
    if !["type", "enum", "const"].contains(key) && !keys.contains(key) {
      raise Unknown(
        path + pointer(key) + " 未支持的关键字或缺失对应 type",
      )
    }
  }
  if m.get("$ref") is Some(reference) {
    guard reference is String(reference_path) else {
      raise Invalid(path + "/$ref 应为字符串")
    }
    guard reference_path.strip_prefix(ctx.prefix) is Some(tail) else {
      raise Unknown(path + " 仅支持本地 " + ctx.prefix + " 引用")
    }
    let key = tail.to_owned()
    if key.contains_any(chars="/~%") || key.is_empty() {
      raise Unknown(path + " 仅支持一级本地引用")
    }
    guard ctx.defs.get(key) is Some(target) else {
      raise Unknown(path + " 找不到 " + reference_path)
    }
    return decode(ctx, target, path, depth + 1, copies)
  }
  let base : Schema = match kind {
    "" => AnyValue
    "boolean" => Choice([Json::boolean(true), Json::boolean(false)], "type")
    "null" => Choice([Json::null()], "type")
    "integer" | "number" => {
      let (lo, hi) = bounds(m, path, "minimum", "maximum", 10000000)
      Scalar(kind, lo, hi)
    }
    "string" => {
      let (lo, hi) = bounds(m, path, "minLength", "maxLength", 1024)
      ctx.material -= lo * copies
      if ctx.material < 0 {
        raise Unknown(path + " 字符串超出样本构造预算")
      }
      Scalar(kind, lo, hi)
    }
    "array" => {
      let (lo, hi) = bounds(m, path, "minItems", "maxItems", 32)
      let item = decode(
        ctx,
        m.get_or_default("items", Json::boolean(true)),
        path + "/items",
        depth + 1,
        copies * (lo + 1),
      )
      ListShape(item, lo, hi)
    }
    _ => {
      let props = fields(
        m.get_or_default("properties", Json::empty_object()),
        path + "/properties",
      )
      let children : Map[String, Schema] = Map([])
      for key, value in props {
        children[key] = decode(
          ctx,
          value,
          path + "/properties" + pointer(key),
          depth + 1,
          copies,
        )
      }
      let open = match m.get("additionalProperties") {
        Some(True) | None => true
        Some(False) => false
        _ => raise Unknown(path + "/additionalProperties 仅支持布尔值")
      }
      let required : Array[String] = []
      if m.get("required") is Some(keys) {
        guard keys is Array(list) else {
          raise Invalid(path + "/required 应为数组")
        }
        if list.length() > 512 {
          raise Unknown(path + "/required 超出 512 个字段的预算")
        }
        for entry in list {
          guard entry is String(k) else {
            raise Invalid(path + "/required 字段名应为字符串")
          }
          if required.contains(k) {
            raise Invalid(path + "/required 字段名重复")
          }
          if !children.contains(k) {
            if !open {
              raise Unknown(
                path + " 必填字段在封闭对象中没有定义",
              )
            }
            ctx.left -= 1
            ctx.material -= copies * (k.length() + 8)
            if ctx.left < 0 || ctx.material < 0 {
              raise Unknown(path + "/required 超出构造预算")
            }
            children[k] = AnyValue
          }
          required.push(k)
        }
      }
      required.sort()
      RecordShape(children, required, open)
    }
  }
  for key in ["enum", "const"] {
    if m.get(key) is Some(v) {
      ctx.material -= v.stringify().length() * copies
      if ctx.material < 0 {
        raise Unknown(path + " 枚举超出样本构造预算")
      }
    }
  }
  if m.get("enum") is Some(options) {
    if m.contains("const") {
      raise Unknown(path + " 不同时支持 const 和 enum")
    }
    guard options is Array(list) else {
      raise Invalid(path + "/enum 应为数组")
    }
    return finite_domain(base, list, path + "/enum", "enum")
  }
  if m.get("const") is Some(item) {
    return finite_domain(base, [item], path + "/const", "const")
  }
  base
}
