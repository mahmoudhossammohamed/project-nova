import 'package:nova_app/core/utils/validators.dart';
import 'package:nova_app/features/auth/domain/repositories/auth_repository.dart';

/// Outcome of a username availability check.
sealed class UsernameCheckResult {
  const UsernameCheckResult();
}

/// The name violates the local rules; no request was made.
final class UsernameInvalid extends UsernameCheckResult {
  const UsernameInvalid(this.issue);
  final FieldIssue issue;
}

/// The name is free.
final class UsernameAvailable extends UsernameCheckResult {
  const UsernameAvailable();
}

/// The server says the name cannot be used ([reason], e.g. `TAKEN`/`RESERVED`).
final class UsernameUnavailable extends UsernameCheckResult {
  const UsernameUnavailable({this.reason});
  final String? reason;
}

/// Validates a username locally first (saving a request) and only then asks
/// the API whether it is available.
class CheckUsernameAvailability {
  /// Creates the use case.
  const CheckUsernameAvailability(this._repository);

  final AuthRepository _repository;

  /// Throws an `AppFailure` when the API call fails.
  Future<UsernameCheckResult> call(String raw) async {
    final username = raw.trim().toLowerCase();
    final issue = Validators.username(username);
    if (issue != null) return UsernameInvalid(issue);
    final result = await _repository.checkUsername(username);
    return result.available
        ? const UsernameAvailable()
        : UsernameUnavailable(reason: result.reason);
  }
}
