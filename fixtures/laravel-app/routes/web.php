<?php

use App\Http\Controllers\Admin\UserController;
use App\Http\Controllers\PostController;
use App\Models\Tag;
use Illuminate\Support\Facades\Route;
use Inertia\Inertia;

Route::get('/', fn () => Inertia::render('Home'))->name('home');

// Explicit binding field + implicit default key.
Route::get('/posts', [PostController::class, 'index'])->name('posts.index');
Route::get('/posts/{post:slug}', [PostController::class, 'show'])->name('posts.show');
Route::get('/posts/{post:slug}/comments/{comment}', [PostController::class, 'comment'])->name('posts.comments.show');
Route::post('/posts', fn () => back())->name('posts.store');

// Implicit binding via getRouteKeyName() on a closure route.
Route::get('/tags/{tag}', fn (Tag $tag) => Inertia::render('Home'))->name('tags.show');

// Optional params + wheres.
Route::get('/archive/{year}/{month?}', fn () => Inertia::render('Home'))
    ->where(['year' => '[0-9]{4}', 'month' => '[0-9]{1,2}'])
    ->name('archive');

// Dynamic allowlist target.
Route::get('/tracks/{track}', fn () => Inertia::render('Home'))->name('tracks.show');
Route::get('/tracks/{track}/lyrics', fn () => Inertia::render('Home'))->name('tracks.lyrics');

// URL::defaults()
Route::prefix('{locale}')->middleware(\App\Http\Middleware\SetDefaultLocale::class)->group(function () {
    Route::get('/about', fn () => Inertia::render('Home'))->name('about');
});

// Domain route.
Route::domain('{account}.example.test')->group(function () {
    Route::get('/dashboard', fn () => Inertia::render('Home'))->name('tenant.dashboard');
});

// Admin: its own Vite entry, must never reach the public bundle.
Route::prefix('admin')->name('admin.')->group(function () {
    Route::get('/', fn () => Inertia::render('Admin/Dashboard'))->name('dashboard');
    Route::get('/users', [UserController::class, 'index'])->name('users.index');
    Route::get('/users/{user}', [UserController::class, 'show'])->name('users.show');
});

// Never referenced from JS: must never appear in any bundle.
Route::get('/internal/secret-report', fn () => 'nope')->name('internal.secret-report');
Route::get('/horizon', fn () => 'nope')->name('horizon.index');

// Unnamed: excluded from the manifest.
Route::get('/unnamed', fn () => 'unnamed');
