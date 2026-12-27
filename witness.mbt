///|
priv struct Proof {
  value : Json
  path : String
  rule : String
  detail : String
}

// The rank uses the compact JSON representation, then lexical order to
// make ties deterministic. Never add an optional branch without a reason.

///|
fn smaller(a : Json, b : Json) -> Bool {
  let x = a.stringify()
  let y = b.stringify()
  x.length() < y.length() || (x.length() == y.length() && x < y)
}

///|
fn keep(best : Proof?, proof : Proof) -> Proof? {
  match best {
    Some(other) if !smaller(proof.value, other.value) => best
    _ => Some(proof)
  }
}

///|
fn near_zero(lo : Int32, hi : Int32) -> Int32 {
  if lo > 0 {
    lo
  } else if hi < 0 {
    hi
  } else {
    0
  }
}

///|
fn seed(s : Schema) -> Json {
  match s {
    AnyValue => @json.to_json(0)
    Choice(values, _) => {
      let mut best = values[0]
      for v in values {
        if smaller(v, best) {
          best = v
        }
      }
      best
    }
    Scalar("string", lo, _) => Json::string("a".repeat(lo))
    Scalar(_, lo, hi) => @json.to_json(near_zero(lo, hi))
    ListShape(child, lo, _) =>
      if lo == 0 {
        Json::array([])
      } else {
        Json::array(Array::make(lo, seed(child)))
      }
    RecordShape(props, required, _) => {
      let m = Map([])
      for k in required {
        m[k] = seed(props[k])
      }
      Json::object(m)
    }
  }
}

// A bounded scalar domain needs only the origin and the first point
// beyond each receiving boundary. For an enum of n values, n+1 distinct
// legal candidates suffice. Number schemas additionally probe a fraction.

///|
fn candidates(a : Schema, b : Schema) -> Array[Json] {
  match a {
    Choice(values, _) => values
    AnyValue =>
      [
        @json.to_json(0),
        Json::string(""),
        Json::null(),
        Json::empty_object(),
        Json::array([]),
      ]
    Scalar("string", lo, hi) => {
      let out = [seed(a)]
      match b {
        Scalar("string", _, cap) if cap < hi && cap >= lo =>
          out.push(Json::string("a".repeat(cap + 1)))
        Choice(values, _) if hi > 0 => {
          let len = if lo == 0 { 1 } else { lo }
          let alphabet = "abcdefghijklmnopqrstuvwxyzABCDEFG".to_array()
          for i in 0..<(values.length() + 1) {
            out.push(
              Json::string(alphabet[i].to_string() + "a".repeat(len - 1)),
            )
          }
        }
        _ => ()
      }
      out
    }
    Scalar(kind, lo, hi) => {
      let n = near_zero(lo, hi)
      let out = [@json.to_json(n)]
      match b {
        Scalar(t, l, h) if t != "string" => {
          if lo < l && l <= hi {
            out.push(@json.to_json(l - 1))
          }
          if h < hi && h >= lo {
            out.push(@json.to_json(h + 1))
          }
        }
        Choice(values, _) =>
          for i in 1..<(values.length() + 1) {
            if n - i >= lo {
              out.push(@json.to_json(n - i))
            }
            if n + i <= hi {
              out.push(@json.to_json(n + i))
            }
          }
        _ => ()
      }
      if kind == "number" && lo < hi {
        let fraction = if n < hi {
          n.to_double() + 0.5
        } else {
          n.to_double() - 0.5
        }
        out.push(Json::number(fraction))
      }
      out
    }
    _ => [seed(a)]
  }
}

///|
fn violation(target : Schema, v : Json, path : String) -> Proof {
  let (rule, detail) = match (target, v) {
    (Choice(_, "enum"), _) =>
      ("enum", "接收方不接受这个枚举值或常量")
    (Choice(_, "const"), _) => ("const", "接收方只接受指定的常量")
    (Scalar("string", lo, hi), String(s)) => {
      let n = s.to_array().length()
      if n < lo {
        (
          "minLength",
          "字符串只有 \{n} 个字符，接收方至少需要 \{lo} 个",
        )
      } else {
        (
          "maxLength",
          "字符串有 \{n} 个字符，接收方最多允许 \{hi} 个",
        )
      }
    }
    (Scalar(t, lo, hi), Number(n, ..)) if t != "string" =>
      if n < lo.to_double() {
        ("minimum", "接收方要求数值至少为 \{lo}")
      } else if n > hi.to_double() {
        ("maximum", "接收方要求数值至多为 \{hi}")
      } else {
        ("type", "接收方只接受整数")
      }
    _ => ("type", "接收方不接受这个值的 JSON 类型")
  }
  { value: v, path, rule, detail, }
}

///|
fn compare_records(a : Schema, b : Schema, path : String) -> Proof? {
  guard a is RecordShape(left, need, allow) &&
    b is RecordShape(right, must, extra) else {
    return None
  }
  guard seed(a) is Object(base) else { return None }
  let mut best : Proof? = None
  for k in must {
    if !need.contains(k) {
      return Some({
        value: Json::object(base),
        path: path + pointer(k),
        rule: "required",
        detail: "发送方可以省略字段「\{k}」，接收方却要求它出现",
      })
    }
  }
  let keys = left.keys().to_array()
  if allow {
    for k in right.keys() {
      if !left.contains(k) {
        keys.push(k)
      }
    }
    if !extra {
      let mut free = "x"
      while left.contains(free) || right.contains(free) {
        free += "x"
      }
      keys.push(free)
    }
  }
  keys.sort()
  for key in keys {
    let source = left.get_or_default(key, AnyValue)
    let location = path + pointer(key)
    let child = match right.get(key) {
      Some(target) => difference(source, target, location)
      None if !extra =>
        Some({
          value: seed(source),
          path: location,
          rule: "additionalProperties",
          detail: "发送方可以附带「\{key}」，接收方拒绝未声明的字段",
        })
      _ => None
    }
    if child is Some(p) {
      let obj = base.copy()
      obj[key] = p.value
      best = keep(best, { ..p, value: Json::object(obj), })
    }
  }
  best
}

///|
fn compare_lists(a : Schema, b : Schema, path : String) -> Proof? {
  guard a is ListShape(item, lo, hi) && b is ListShape(target, min, max) else {
    return None
  }
  if lo < min {
    return Some({
      value: seed(a),
      path,
      rule: "minItems",
      detail: "发送方可以只提供 \{lo} 项，接收方至少需要 \{min} 项",
    })
  }
  if lo > max {
    return Some({
      value: seed(a),
      path,
      rule: "maxItems",
      detail: "发送方最少提供 \{lo} 项，接收方最多允许 \{max} 项",
    })
  }
  let mut best : Proof? = None
  if max < hi {
    let arr = Json::array(Array::make(max + 1, seed(item)))
    best = Some({
      value: arr,
      path,
      rule: "maxItems",
      detail: "接收方最多允许 \{max} 项",
    })
  }
  if hi > 0 && max > 0 && difference(item, target, path + "/0") is Some(p) {
    let count = if lo == 0 { 1 } else { lo }
    let arr = Array::make(count, seed(item))
    arr[0] = p.value
    best = keep(best, { ..p, value: Json::array(arr), })
  }
  best
}

// Find one member of source \ target. None is a subset proof, possible
// only after both documents were lowered into the supported fragment.

///|
fn difference(source : Schema, target : Schema, path : String) -> Proof? {
  match (source, target) {
    (_, AnyValue) => None
    (RecordShape(_, _, _), RecordShape(_, _, _)) =>
      compare_records(source, target, path)
    (ListShape(_, _, _), ListShape(_, _, _)) =>
      compare_lists(source, target, path)
    _ => {
      let mut best : Proof? = None
      for v in candidates(source, target) {
        if !accepts(target, v) {
          best = keep(best, violation(target, v, path))
        }
      }
      best
    }
  }
}
