import 'package:drift/drift.dart' show driftRuntimeOptions;
import 'package:drift/native.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:lumina_notes/app_scope.dart';
import 'package:lumina_notes/data/local_db.dart';
import 'package:lumina_notes/data/local_repository.dart';
import 'package:lumina_notes/data/models.dart';
import 'package:lumina_notes/data/session_store.dart';

import 'fakes.dart';

void main() {
  driftRuntimeOptions.dontWarnAboutMultipleDatabases = true;

  late LocalRepository repo;
  setUp(() => repo = LocalRepository(LocalDb.forTesting(NativeDatabase.memory())));
  tearDown(() => repo.db.close());

  test('owner_change_wipes_local_db', () async {
    await ensureOwner(repo, 'http://a', 1);
    await repo.createBookshelf('Mine');
    await repo.removeOp((await repo.pendingOps()).single.seq);
    await repo.setMeta('cursor', 'c');
    await ensureOwner(repo, 'http://a', 2);
    expect(await repo.bookshelves(), isEmpty);
    expect(await repo.meta('cursor'), isNull);
    expect(await repo.meta('owner'), 'http://a|2');
  });

  test('server url change also wipes', () async {
    await ensureOwner(repo, 'http://a', 1);
    await repo.createBookshelf('Mine');
    await repo.removeOp((await repo.pendingOps()).single.seq);
    await ensureOwner(repo, 'http://b', 1);
    expect(await repo.bookshelves(), isEmpty);
  });

  test('same owner keeps data', () async {
    await ensureOwner(repo, 'http://a', 1);
    await repo.createBookshelf('Mine');
    await ensureOwner(repo, 'http://a', 1);
    expect((await repo.bookshelves()).single.name, 'Mine');
  });

  test('owner change refuses to discard unsynced edits', () async {
    await ensureOwner(repo, 'http://a', 1);
    await repo.createBookshelf('Pending');

    await expectLater(ensureOwner(repo, 'http://b', 1), throwsA(isA<RuleException>()));

    expect((await repo.bookshelves()).single.name, 'Pending');
    expect(await repo.pendingCount(), 1);
  });

  test('signOut syncs changes before clearing the local cache', () async {
    final session = SessionStore(MemoryKeyValueStore());
    await session.load();
    final api = FakeApiClient();
    final services = AppServices(session: session, apiFactory: (_, _) => api, local: repo, autoSync: false);
    await services.signIn(
      'http://a',
      const AuthResult(
        token: 't',
        user: User(id: 1, email: '', name: ''),
      ),
    );
    expect(services.repo, same(repo));
    await services.repo.createBookshelf('Offline shelf');
    expect(await services.pendingCount(), 1);
    expect(await services.signOut(), isTrue);
    expect(await repo.bookshelves(), isEmpty);
    expect(api.shelves.values.single.name, 'Offline shelf');
    expect(session.isSignedIn, isFalse);
  });

  test('signOut refuses while edits remain unsynced and preserves them', () async {
    final session = SessionStore(MemoryKeyValueStore());
    await session.load();
    final api = FakeApiClient()..syncError = Exception('offline');
    final services = AppServices(session: session, apiFactory: (_, _) => api, local: repo, autoSync: false);
    await services.signIn(
      'http://a',
      const AuthResult(
        token: 't',
        user: User(id: 1, email: '', name: ''),
      ),
    );
    await services.repo.createBookshelf('Pending shelf');

    expect(await services.signOut(), isFalse);

    expect(session.isSignedIn, isTrue);
    expect((await repo.bookshelves()).single.name, 'Pending shelf');
    expect(await repo.pendingCount(), 1);
  });

  test('expired session can be cleared while retaining local edits for reauth', () async {
    final session = SessionStore(MemoryKeyValueStore());
    await session.load();
    final services = AppServices(session: session, apiFactory: (_, _) => FakeApiClient(), local: repo, autoSync: false);
    const auth = AuthResult(
      token: 't',
      user: User(id: 1, email: '', name: ''),
    );
    await services.signIn('http://a', auth);
    await services.repo.createBookshelf('Offline shelf');

    expect(await services.signOut(preserveLocal: true), isTrue);
    expect(session.isSignedIn, isFalse);
    expect((await repo.bookshelves()).single.name, 'Offline shelf');
    expect(await repo.pendingCount(), 1);

    await services.signIn('http://a', auth);
    expect((await services.repo.bookshelves()).single.name, 'Offline shelf');
    expect(await repo.pendingCount(), 1);
  });
}
