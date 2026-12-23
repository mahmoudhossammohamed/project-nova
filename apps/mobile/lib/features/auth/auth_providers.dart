import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:nova_app/core/network/network_providers.dart';
import 'package:nova_app/core/storage/account_snapshot.dart';
import 'package:nova_app/features/auth/data/datasources/auth_remote_data_source.dart';
import 'package:nova_app/features/auth/data/repositories/auth_repository_impl.dart';
import 'package:nova_app/features/auth/domain/repositories/auth_repository.dart';
import 'package:nova_app/features/auth/domain/usecases/check_username_availability.dart';

/// HTTP data source of the auth module.
final authRemoteDataSourceProvider = Provider<AuthRemoteDataSource>(
  (ref) => AuthRemoteDataSource(ref.watch(apiClientProvider)),
);

/// The auth repository (override with a fake in tests).
final authRepositoryProvider = Provider<AuthRepository>(
  (ref) => AuthRepositoryImpl(
    remote: ref.watch(authRemoteDataSourceProvider),
    tokens: ref.watch(tokenManagerProvider),
    snapshot: ref.watch(accountSnapshotProvider),
  ),
);

/// Username availability use case.
final checkUsernameAvailabilityProvider = Provider<CheckUsernameAvailability>(
  (ref) => CheckUsernameAvailability(ref.watch(authRepositoryProvider)),
);
