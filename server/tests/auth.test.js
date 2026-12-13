import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";

process.env.JWT_SECRET = "auth-test-secret";

const { registerUser, loginUser } = await import(
  "../controllers/userController.js"
);
const { protect } = await import("../middlewares/auth.js");
const { default: User } = await import("../models/User.js");

const originalMethods = {
  create: User.create,
  findOne: User.findOne,
  findById: User.findById,
};

const createResponse = () => {
  const response = {
    statusCode: 200,
    body: undefined,
    status(code) {
      response.statusCode = code;
      return response;
    },
    json(body) {
      response.body = body;
      return response;
    },
  };

  return response;
};

const createRequest = (authorization) => ({
  headers: authorization === undefined ? {} : { authorization },
});

const mockFindOne = (value) => {
  const query = Promise.resolve(value);
  query.select = async () => value;
  return query;
};

afterEach(() => {
  User.create = originalMethods.create;
  User.findOne = originalMethods.findOne;
  User.findById = originalMethods.findById;
});

describe("registration", () => {
  it("registers a user and returns the existing token response shape", async () => {
    User.findOne = async () => null;
    User.create = async () => ({ _id: "user-1" });

    const response = createResponse();
    await registerUser(
      {
        body: {
          name: "Test User",
          email: "test@example.com",
          password: "correct-password",
        },
      },
      response
    );

    assert.equal(response.statusCode, 200);
    assert.equal(response.body.success, true);
    assert.ok(response.body.token);
    assert.equal(jwt.verify(response.body.token, process.env.JWT_SECRET).id, "user-1");
  });

  it("rejects duplicate registration", async () => {
    User.findOne = () => mockFindOne({ _id: "existing-user" });

    const response = createResponse();
    await registerUser(
      {
        body: {
          name: "Test User",
          email: "test@example.com",
          password: "correct-password",
        },
      },
      response
    );

    assert.equal(response.statusCode, 409);
    assert.deepEqual(response.body, {
      success: false,
      message: "User already exists",
    });
  });
});

describe("login", () => {
  it("logs in with a correct password", async () => {
    const passwordHash = await bcrypt.hash("correct-password", 4);
    User.findOne = () => mockFindOne({
      _id: "user-1",
      password: passwordHash,
    });

    const response = createResponse();
    await loginUser(
      {
        body: {
          email: "test@example.com",
          password: "correct-password",
        },
      },
      response
    );

    assert.equal(response.statusCode, 200);
    assert.equal(response.body.success, true);
    assert.ok(response.body.token);
  });

  it("rejects an incorrect password", async () => {
    const passwordHash = await bcrypt.hash("correct-password", 4);
    User.findOne = () => mockFindOne({
      _id: "user-1",
      password: passwordHash,
    });

    const response = createResponse();
    await loginUser(
      {
        body: {
          email: "test@example.com",
          password: "wrong-password",
        },
      },
      response
    );

    assert.equal(response.statusCode, 401);
    assert.equal(response.body.success, false);
  });

  it("rejects a nonexistent user without exposing account existence", async () => {
    User.findOne = () => mockFindOne(null);

    const response = createResponse();
    await loginUser(
      {
        body: {
          email: "missing@example.com",
          password: "any-password",
        },
      },
      response
    );

    assert.equal(response.statusCode, 401);
    assert.deepEqual(response.body, {
      success: false,
      message: "Invalid email or password. Please try again",
    });
  });
});

describe("protected routes", () => {
  it("rejects a missing authorization header", async () => {
    const response = createResponse();
    let called = false;

    await protect(createRequest(), response, () => {
      called = true;
    });

    assert.equal(response.statusCode, 401);
    assert.equal(response.body.success, false);
    assert.equal(called, false);
  });

  it("rejects malformed bearer credentials", async () => {
    const response = createResponse();

    await protect(createRequest("Bearer"), response, () => {});

    assert.equal(response.statusCode, 401);
    assert.equal(response.body.success, false);
  });

  it("rejects an invalid JWT", async () => {
    const response = createResponse();

    await protect(createRequest("Bearer invalid-token"), response, () => {});

    assert.equal(response.statusCode, 401);
    assert.equal(response.body.success, false);
  });

  it("rejects an expired JWT", async () => {
    const token = jwt.sign({ id: "user-1" }, process.env.JWT_SECRET, {
      expiresIn: -1,
    });
    const response = createResponse();

    await protect(createRequest(`Bearer ${token}`), response, () => {});

    assert.equal(response.statusCode, 401);
    assert.equal(response.body.success, false);
  });

  it("accepts the frontend raw-token format and standard bearer format", async () => {
    User.findById = async (id) => ({ _id: id, name: "Test User" });
    const token = jwt.sign({ id: "user-1" }, process.env.JWT_SECRET);

    for (const authorization of [token, `Bearer ${token}`]) {
      const response = createResponse();
      const request = createRequest(authorization);
      let called = false;

      await protect(request, response, () => {
        called = true;
      });

      assert.equal(response.statusCode, 200);
      assert.equal(called, true);
      assert.equal(request.user._id, "user-1");
    }
  });

  it("rejects a valid token when its user no longer exists", async () => {
    User.findById = async () => null;
    const token = jwt.sign({ id: "deleted-user" }, process.env.JWT_SECRET);
    const response = createResponse();

    await protect(createRequest(`Bearer ${token}`), response, () => {});

    assert.equal(response.statusCode, 401);
    assert.equal(response.body.success, false);
  });
});
