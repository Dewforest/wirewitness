// A full pass over a concrete JSON instance, independent of candidate generation.

///|
fn accepts(schema : Schema, value : Json) -> Bool {
  match (schema, value) {
    (AnyValue, _) => true
    (Choice(values, _), _) => values.contains(value)
    (Scalar("string", lo, hi), String(s)) => {
      let length = s.to_array().length()
      length >= lo && length <= hi
    }
    (Scalar(kind, lo, hi), Number(n, ..)) =>
      kind != "string" &&
      n >= lo.to_double() &&
      n <= hi.to_double() &&
      (kind == "number" || n.to_int().to_double() == n)
    (ListShape(item, lo, hi), Array(values)) => {
      if values.length() < lo || values.length() > hi {
        return false
      }
      for each in values {
        if !accepts(item, each) {
          return false
        }
      }
      true
    }
    (RecordShape(props, required, open), Object(m)) => {
      for key in required {
        if !m.contains(key) {
          return false
        }
      }
      for key, v in m {
        match props.get(key) {
          Some(child) => if !accepts(child, v) { return false }
          None => if !open { return false }
        }
      }
      true
    }
    _ => false
  }
}
