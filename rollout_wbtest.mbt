///|
fn endpoint(request : Json, response : Json) -> String {
  let doc : Json = {
    "openapi": "3.1.0",
    "paths": {
      "/events": {
        "post": {
          "requestBody": {
            "content": { "application/json": { "schema": request } },
          },
          "responses": {
            "201": { "content": { "application/json": { "schema": response } } },
          },
        },
      },
    },
  }
  doc.stringify()
}

///|
fn orders(
  old : String,
  fresh : String,
  code : Int32,
  expected : Array[Int32],
  bridge~ : String = "",
  plain~ : Bool = false,
) -> Array[Json] raise {
  let result = if plain {
    plan_rollout(old, fresh, bridge, "", "", "")
  } else {
    plan_rollout(old, fresh, bridge, "/events", "POST", "201")
  }
  guard @json.parse(result) is Object(top) && top["paths"] is Array(paths) else {
    fail(result)
  }
  assert_true(top["code"] == @json.to_json(code))
  assert_eq(paths.length(), expected.length())
  for i, path in paths {
    guard path is Object(p) && p["checks"] is Array(checks) else {
      fail(result)
    }
    assert_true(p["code"] == @json.to_json(expected[i]))
    assert_eq(checks.length(), if i == 2 { 4 } else { 2 })
  }
  paths
}

///|
fn check_at(
  paths : Array[Json],
  i : Int32,
  j : Int32,
) -> Map[String, Json] raise {
  guard paths[i] is Object(path) &&
    path["checks"] is Array(checks) &&
    checks[j] is Object(check) else {
    fail("Missing rollout check")
  }
  check
}

///|
test "rollout truth table for mixed client and server pairs" {
  let few : Json = { "const": "ok" }
  let both : Json = { "enum": ["ok", "hold"] }
  let first = endpoint(few, both)
  let second = endpoint(both, few)
  ignore(orders(first, second, 0, [0, 1]))
  ignore(orders(second, first, 0, [1, 0]))
  ignore(orders(first, first, 0, [0, 0]))
  ignore(orders(endpoint(few, few), endpoint(both, both), 1, [1, 1]))
}

///|
test "response counterexamples follow the emitting server" {
  let old = endpoint(true, { "const": "A" })
  let fresh = endpoint(true, { "const": "B" })
  let paths = orders(old, fresh, 1, [1, 1])
  let from_new = check_at(paths, 0, 1)
  let from_old = check_at(paths, 1, 1)
  assert_true(from_new["source"] == Json::string("new"))
  assert_true(from_new["target"] == Json::string("old"))
  assert_true(from_new["witness"] == Json::string("B"))
  assert_true(from_old["source"] == Json::string("old"))
  assert_true(from_old["target"] == Json::string("new"))
  assert_true(from_old["witness"] == Json::string("A"))
  assert_true(from_old["httpStatus"] == Json::string("201"))
}

///|
test "bridge can widen requests and narrow responses at the same time" {
  let old = endpoint({ "const": "A" }, { "enum": ["ok", "pending"] })
  let fresh = endpoint({ "const": "B" }, { "enum": ["ok", "retry"] })
  let bridge = endpoint({ "enum": ["A", "B"] }, { "const": "ok" })
  let paths = orders(old, fresh, 0, [1, 1, 0], bridge~)
  for j in 0..<4 {
    let check = check_at(paths, 2, j)
    assert_true(check["code"] == @json.to_json(0))
    assert_true(check["server"] == Json::string("bridge"))
    assert_true(
      check["client"] == Json::string(if j < 2 { "old" } else { "new" }),
    )
  }
}

///|
test "bridge must serve new clients as well as old" {
  let old = endpoint({ "const": "A" }, { "enum": ["ok", "pending"] })
  let fresh = endpoint({ "const": "B" }, { "const": "ok" })
  let bad = endpoint({ "enum": ["A", "B"] }, { "const": "pending" })
  let paths = orders(old, fresh, 1, [1, 1, 1], bridge=bad)
  let check = check_at(paths, 2, 3)
  assert_true(check["source"] == Json::string("bridge"))
  assert_true(check["target"] == Json::string("new"))
  assert_true(check["witness"] == Json::string("pending"))
}

///|
test "an unknown alone prevents success and cannot erase a known counterexample" {
  let old = endpoint({ "const": "A" }, true)
  let fresh = endpoint({ "const": "B" }, { "oneOf": [{}] })
  let bridge = endpoint(true, true)
  let paths = orders(old, fresh, 2, [1, 1, 2], bridge~)
  assert_true(check_at(paths, 0, 0)["witness"] == Json::string("A"))
  assert_true(check_at(paths, 0, 1)["status"] == Json::string("unknown"))
  assert_true(check_at(paths, 2, 3)["status"] == Json::string("unknown"))
}

///|
test "invalid bridge overrides a known safe direct path" {
  let same = endpoint(true, true)
  ignore(orders(same, same, 3, [0, 0, 3], bridge="{"))
  ignore(orders(same, same, 3, [0, 0, 3], bridge=endpoint(true, { "type": 3 })))
  ignore(orders(same, same, 0, [0, 0, 2], bridge=endpoint(false, true)))
}

///|
test "plain schema rollout requires both inclusions and preserves null" {
  let a = "{\"enum\":[null,1]}"
  let b = "{\"const\":1}"
  let paths = orders(a, b, 1, [1, 1, 1], bridge=a, plain=true)
  assert_true(check_at(paths, 0, 0)["witness"] == Json::null())
  assert_true(check_at(paths, 1, 1)["witness"] == Json::null())
  assert_true(check_at(paths, 2, 3)["witness"] == Json::null())
  ignore(orders("true", "{}", 0, [0, 0], plain=true))
}

///|
test "malformed input wins over unsupported shapes in either order" {
  ignore(orders("false", "{", 3, [3, 3], plain=true))
  ignore(orders("{", "false", 3, [3, 3], plain=true))
  ignore(orders("false", "false", 2, [2, 2], plain=true))
  ignore(orders("true", " ".repeat(131073), 2, [2, 2], plain=true))
}

///|
test "OpenAPI missing selected response cannot pass as unconstrained" {
  let same = endpoint(true, true)
  let report = plan_rollout(same, same, "", "/events", "post", "200")
  guard @json.parse(report) is Object(m) && m["paths"] is Array(paths) else {
    fail(report)
  }
  assert_true(m["code"] == @json.to_json(2))
  assert_true(check_at(paths, 0, 0)["code"] == @json.to_json(0))
  assert_true(check_at(paths, 0, 1)["code"] == @json.to_json(2))
}
